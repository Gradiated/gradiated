use super::support::qualify_chat;
use super::*;
use crate::test_support::{TestServingState, WORKSPACE_ID};

fn state() -> TestServingState {
    let mut state = TestServingState::ready();
    let model = state.model.as_mut().unwrap();
    model.deployments[0].release.lora_enabled = Some(true);
    state.adapter = Some(crate::PrivateAdapter {
        workspace_id: WORKSPACE_ID,
        organization_slug: "acme".to_owned(),
        task_name: "task-a".to_owned(),
        version_id: Uuid::from_u128(77),
        name: "task-a-v1".to_owned(),
        status: "available".to_owned(),
        size_bytes: 10,
        base_model_id: model.id.clone(),
        base_model_revision: model.deployments[0].release.model_revision.clone(),
        sha256: "a".repeat(64),
        format: crate::AdapterFormat::PeftLora,
        num_tokens: None,
        source_kind: None,
        candidates: Vec::new(),
        questions: Default::default(),
    });
    state
}

async fn private_request(
    state: Arc<TestServingState>,
    selector: &str,
) -> Result<QualifiedRequest, GatewayError> {
    let body = serde_json::to_vec(
        &serde_json::json!({"model": selector, "messages": [{"role": "user", "content": "hello"}]}),
    )
    .unwrap();
    qualify_chat(state, &body).await
}

#[tokio::test]
async fn production_and_exact_version_resolve_to_the_same_pinned_identity() {
    let state = Arc::new(state());
    let adapter = state.adapter.as_ref().unwrap();
    let exact = private_request(state.clone(), &adapter.model_id())
        .await
        .unwrap();
    let production = private_request(state.clone(), "acme/task-a").await.unwrap();
    assert_eq!(production.request.model, adapter.model_id());
    assert_eq!(exact.adapter, production.adapter);
    assert_eq!(exact.pricing, production.pricing);
    assert_eq!(
        exact.local_capacity().deployment.release.lora_enabled,
        Some(true)
    );
    assert_ne!(
        adapter.served_digest(&exact.local_capacity().release_digest),
        exact.local_capacity().release_digest
    );
    assert_eq!(
        *state.requested_models.lock().unwrap(),
        ["acme/task-a/task-a-v1", "model-a", "acme/task-a", "model-a"]
    );
}

#[tokio::test]
async fn names_carry_the_organization_slug() {
    let state = Arc::new(state());
    let canonical = state.adapter.as_ref().unwrap().model_id();
    assert_eq!(canonical, "acme/task-a/task-a-v1");

    for model in ["ACME/task-a/task-a-v1", "acme/task-a"] {
        let request = private_request(state.clone(), model).await.unwrap();
        assert_eq!(request.request.model, canonical, "{model}");
    }
    for model in [
        "other/task-a/task-a-v1",
        "acme/task-a/v2",
        "acme/task-b",
        "task-a",
        "task-a-v1",
    ] {
        assert_eq!(
            private_request(state.clone(), model).await.err(),
            Some(GatewayError::ModelNotFound),
            "{model}"
        );
    }
}

#[tokio::test]
async fn an_alias_cannot_replace_an_adapters_pinned_base_model() {
    let mut state = state();
    let model = state.model.as_mut().unwrap();
    model.aliases = vec![model.id.clone()];
    model.id = "replacement-model".to_owned();

    assert_eq!(
        private_request(Arc::new(state), "acme/task-a").await.err(),
        Some(GatewayError::ModelUnavailable)
    );
}

#[tokio::test]
async fn rejects_other_workspaces_and_missing_versions() {
    let mut state = state();
    state.adapter.as_mut().unwrap().workspace_id = Uuid::from_u128(123);
    assert_eq!(
        private_request(Arc::new(state), "acme/task-a/task-a-v1")
            .await
            .err(),
        Some(GatewayError::ModelNotFound)
    );
    assert_eq!(
        private_request(Arc::new(TestServingState::ready()), "acme/task-a/task-a-v1")
            .await
            .err(),
        Some(GatewayError::ModelNotFound)
    );
}

#[tokio::test]
async fn an_adapter_without_qualified_deployments_degrades_to_its_base_model() {
    for mismatch in ["disabled", "revision", "native", "system_one"] {
        let mut state = state();
        let release = &mut state.model.as_mut().unwrap().deployments[0].release;
        match mismatch {
            "disabled" => release.lora_enabled = None,
            "revision" => release.model_revision = "different".to_owned(),
            "native" => release.runtime_revision = "native-test".to_owned(),
            _ => release.protocol = Some(crate::RuntimeProtocol::SystemOne),
        }
        let base_deployment = state.model.as_ref().unwrap().deployments[0].id;
        let result = private_request(Arc::new(state), "acme/task-a/task-a-v1").await;

        match mismatch {
            // The base model serves the request through the chat protocol, without the adapter.
            "disabled" | "revision" => {
                let request = result.unwrap();
                assert_eq!(request.local, None, "{mismatch}");
                assert_eq!(
                    request.base.unwrap().deployment.id,
                    base_deployment,
                    "{mismatch}"
                );
                assert_eq!(request.request.model, "acme/task-a/task-a-v1");
                assert!(request.adapter.is_some());
            }
            // A deployment that cannot serve chat is not base capacity either.
            _ => assert_eq!(
                result.err(),
                Some(GatewayError::ModelUnavailable),
                "{mismatch}"
            ),
        }
    }
}

#[tokio::test]
async fn rejects_private_names_that_collide_with_public_catalog_models() {
    let mut state = state();
    state.model.as_mut().unwrap().id = "acme/task-a".to_owned();
    assert_eq!(
        private_request(Arc::new(state), "acme/task-a").await.err(),
        Some(GatewayError::ServingStateUnavailable)
    );
}

#[tokio::test]
async fn serves_the_adapter_only_on_its_qualified_training_revision() {
    for training_revision in ["bf16-training", "unqualified"] {
        let mut state = state();
        state.adapter.as_mut().unwrap().base_model_revision = training_revision.to_owned();
        state.model.as_mut().unwrap().deployments[0]
            .release
            .lora_base_model_revision = Some("bf16-training".to_owned());

        let result = private_request(Arc::new(state), "acme/task-a/task-a-v1").await;
        if training_revision == "bf16-training" {
            let request = result.unwrap();
            assert_eq!(
                request
                    .local_capacity()
                    .deployment
                    .release
                    .lora_base_model_revision
                    .as_deref(),
                Some("bf16-training")
            );
            assert_ne!(
                request.local_capacity().deployment.release.model_revision,
                "bf16-training"
            );
        } else {
            let request = result.unwrap();
            assert_eq!(request.local, None);
            assert!(request.base.is_some());
        }
    }
}

fn cartridge_state(enabled: Option<bool>) -> TestServingState {
    let mut state = state();
    let adapter = state.adapter.as_mut().unwrap();
    adapter.format = crate::AdapterFormat::Cartridge;
    adapter.num_tokens = Some(512);
    state.model.as_mut().unwrap().deployments[0]
        .release
        .cartridge_enabled = enabled;
    state
}

#[tokio::test]
async fn a_cartridge_routes_only_to_cartridge_enabled_deployments() {
    let request = private_request(Arc::new(cartridge_state(Some(true))), "acme/task-a")
        .await
        .unwrap();
    assert_eq!(
        request
            .local_capacity()
            .deployment
            .release
            .cartridge_enabled,
        Some(true)
    );
    assert_eq!(request.request.cartridge_tokens, 512);

    assert_eq!((&request.base, &request.external), (&None, &None));

    // Fails closed: no base-model or OpenRouter fallback, even for a mapped model.
    for enabled in [None, Some(false)] {
        let mut state = cartridge_state(enabled);
        state.model.as_mut().unwrap().openrouter_model_id = Some("vendor/model".to_owned());
        assert_eq!(
            private_request(Arc::new(state), "acme/task-a").await.err(),
            Some(GatewayError::ModelUnavailable),
            "{enabled:?}"
        );
    }
}

#[tokio::test]
async fn a_cartridge_takes_its_positions_out_of_the_context_limit() {
    let lora = private_request(Arc::new(state()), "acme/task-a")
        .await
        .unwrap();
    let cartridge = private_request(Arc::new(cartridge_state(Some(true))), "acme/task-a")
        .await
        .unwrap();

    assert_eq!(lora.request.cartridge_tokens, 0);
    assert_eq!(cartridge.max_context_tokens, lora.max_context_tokens - 512);
    assert_eq!(cartridge.max_prompt_tokens, lora.max_prompt_tokens - 512);
}

#[tokio::test]
async fn a_cartridge_without_its_length_is_invalid() {
    let mut state = cartridge_state(Some(true));
    state.adapter.as_mut().unwrap().num_tokens = None;
    assert!(private_request(Arc::new(state), "acme/task-a")
        .await
        .is_err());
}

#[tokio::test]
async fn a_version_published_from_an_artifact_never_degrades_to_its_base_model() {
    let published = || {
        let mut state = state();
        state.adapter.as_mut().unwrap().source_kind = Some("grad".to_owned());
        state.model.as_mut().unwrap().openrouter_model_id = Some("vendor/model".to_owned());
        state
    };
    let request = private_request(Arc::new(published()), "acme/task-a")
        .await
        .unwrap();
    assert_eq!((&request.base, &request.external), (&None, &None));

    let mut state = published();
    state.model.as_mut().unwrap().deployments[0]
        .release
        .lora_enabled = None;
    assert_eq!(
        private_request(Arc::new(state), "acme/task-a").await.err(),
        Some(GatewayError::ModelUnavailable)
    );
}

fn router_state(head_bundles: Option<bool>) -> TestServingState {
    let mut state = state();
    let adapter = state.adapter.as_mut().unwrap();
    adapter.format = crate::AdapterFormat::RouterBundle;
    adapter.source_kind = Some("grad".to_owned());
    adapter.candidates = vec!["openai/gpt-5-mini".to_owned(), "openai/gpt-5.5".to_owned()];
    let release = &mut state.model.as_mut().unwrap().deployments[0].release;
    release.protocol = Some(crate::RuntimeProtocol::SystemOne);
    release.lora_enabled = None;
    // Some(true): the release lists router_bundle in head_formats; Some(false): an empty list.
    release.head_formats = head_bundles.map(|on| {
        if on {
            vec!["router_bundle".to_owned()]
        } else {
            Vec::new()
        }
    });
    state
}

async fn router_request(state: TestServingState) -> Result<QualifiedRequest, GatewayError> {
    let questions = serde_json::json!({"model": {"type": "choice", "criteria": ["openai/gpt-5-mini", "openai/gpt-5.5"]}});
    router_request_with(state, questions).await
}

async fn router_request_with(
    state: TestServingState,
    questions: serde_json::Value,
) -> Result<QualifiedRequest, GatewayError> {
    let body = serde_json::json!({"model": "acme/task-a", "state": [{"role": "user", "content": "hi"}], "questions": questions});
    super::support::qualify(
        Arc::new(state),
        &super::support::headers(&super::support::WORKSPACE_KEY),
        &serde_json::to_vec(&body).unwrap(),
        RequestKind::SystemOne,
    )
    .await
}

#[tokio::test]
async fn a_router_runs_on_a_head_bundle_systemone_runtime_under_its_runtime_name() {
    let request = router_request(router_state(Some(true))).await.unwrap();
    let release = &request.local_capacity().deployment.release;
    assert!(release.is_system_one() && release.serves_head_format("router_bundle"));
    assert_eq!(
        request.request.runtime_model_name.as_deref(),
        Some(format!("{WORKSPACE_ID}/{}", Uuid::from_u128(77)).as_str())
    );
    assert_eq!(request.request.model, "acme/task-a/task-a-v1");
    assert!(
        request
            .request
            .decision
            .as_ref()
            .unwrap()
            .independent_choices
    );
    // Fails closed: neither the base model nor OpenRouter answers for a router.
    assert_eq!((&request.base, &request.external), (&None, &None));
}

#[tokio::test]
async fn a_router_never_runs_on_lora_or_ordinary_systemone_deployments() {
    for head_bundles in [None, Some(false)] {
        assert_eq!(
            router_request(router_state(head_bundles)).await.err(),
            Some(GatewayError::ModelUnavailable),
            "{head_bundles:?}"
        );
    }
    let mut state = router_state(Some(true));
    state.adapter.as_mut().unwrap().base_model_revision = "another-backbone".to_owned();
    assert_eq!(
        router_request(state).await.err(),
        Some(GatewayError::ModelUnavailable)
    );
    // A router over the chat endpoint is refused, like any SystemOne model.
    let mut lora_deployment = router_state(Some(true));
    let release = &mut lora_deployment.model.as_mut().unwrap().deployments[0].release;
    release.protocol = None;
    release.lora_enabled = Some(true);
    assert_eq!(
        router_request(lora_deployment).await.err(),
        Some(GatewayError::ModelUnavailable)
    );
}

#[tokio::test]
async fn a_lora_never_runs_on_a_router_runtime() {
    let mut state = router_state(Some(true));
    let adapter = state.adapter.as_mut().unwrap();
    adapter.format = crate::AdapterFormat::PeftLora;
    adapter.source_kind = None;
    assert!(private_request(Arc::new(state), "acme/task-a")
        .await
        .is_err());
}

#[tokio::test]
async fn ordinary_systemone_models_keep_checking_that_probabilities_sum_to_one() {
    let mut state = TestServingState::ready();
    state.model.as_mut().unwrap().deployments[0]
        .release
        .protocol = Some(crate::RuntimeProtocol::SystemOne);
    let mut body = crate::systemone::fixtures::request_value();
    body["model"] = serde_json::json!(state.model.as_ref().unwrap().id);
    let request = super::support::qualify(
        Arc::new(state),
        &super::support::headers(&super::support::WORKSPACE_KEY),
        &serde_json::to_vec(&body).unwrap(),
        RequestKind::SystemOne,
    )
    .await
    .unwrap();
    assert!(
        !request
            .request
            .decision
            .as_ref()
            .unwrap()
            .independent_choices
    );
}

#[tokio::test]
async fn a_router_runtime_never_answers_under_its_base_models_name() {
    let mut state = router_state(Some(true));
    state.adapter = None;
    let mut body = crate::systemone::fixtures::request_value();
    body["model"] = serde_json::json!(state.model.as_ref().unwrap().id);
    let result = super::support::qualify(
        Arc::new(state),
        &super::support::headers(&super::support::WORKSPACE_KEY),
        &serde_json::to_vec(&body).unwrap(),
        RequestKind::SystemOne,
    )
    .await;
    // Not a 5xx: with only heads-only runtimes, the base name is simply not callable.
    assert_eq!(result.err(), Some(GatewayError::ModelUnavailable));
}

async fn router_version_with_preview(preview: Vec<Uuid>) -> Result<QualifiedRequest, GatewayError> {
    router_version_with_status(preview, crate::model::ModelStatus::Unavailable).await
}

async fn router_version_with_status(
    preview: Vec<Uuid>,
    status: crate::model::ModelStatus,
) -> Result<QualifiedRequest, GatewayError> {
    let mut state = router_state(Some(true));
    state.model.as_mut().unwrap().status = status;
    let questions = serde_json::json!({"model": {"type": "choice", "criteria": ["openai/gpt-5-mini", "openai/gpt-5.5"]}});
    let body = serde_json::json!({"model": "acme/task-a", "state": [{"role": "user", "content": "hi"}], "questions": questions});
    let body = serde_json::to_vec(&body).unwrap();
    let coordinator =
        RequestCoordinator::new(Arc::new(state)).with_head_preview_workspaces(preview);
    let request_headers = super::support::headers(&super::support::WORKSPACE_KEY);
    let classified = coordinator
        .classify(
            &request_headers,
            &body,
            crate::test_support::metadata().received_at,
            Protocol::OpenAiChat,
        )
        .await?;
    coordinator.qualify(
        crate::test_support::metadata(),
        &request_headers,
        classified.hosted,
        &body,
        RequestKind::SystemOne,
    )
}

#[tokio::test]
async fn an_allowlisted_workspace_runs_its_head_bundle_versions_before_launch() {
    // By default an unavailable base model refuses its router versions too.
    assert_eq!(
        router_version_with_preview(Vec::new()).await.err(),
        Some(GatewayError::ModelUnavailable)
    );
    assert_eq!(
        router_version_with_preview(vec![Uuid::from_u128(5)])
            .await
            .err(),
        Some(GatewayError::ModelUnavailable)
    );
    // A retired model is not reactivated for an allowlisted workspace.
    assert_eq!(
        router_version_with_status(vec![WORKSPACE_ID], crate::model::ModelStatus::Retired)
            .await
            .err(),
        Some(GatewayError::ModelUnavailable)
    );
    let request = router_version_with_preview(vec![WORKSPACE_ID])
        .await
        .unwrap();
    assert!(request
        .local_capacity()
        .deployment
        .release
        .serves_head_format("router_bundle"));
}

async fn verify_router_base_name(
    status: crate::model::ModelStatus,
    verification_workspace: Option<Uuid>,
    target: bool,
    canary: bool,
) -> Result<QualifiedRequest, GatewayError> {
    let mut state = router_state(Some(true));
    state.adapter = None;
    let model = state.model.as_mut().unwrap();
    model.status = status;
    let deployment = model.deployments[0].id;
    let mut body = crate::systemone::fixtures::request_value();
    body["model"] = serde_json::json!(model.id);
    let body = serde_json::to_vec(&body).unwrap();
    let coordinator = RequestCoordinator::new(Arc::new(state))
        .with_verification_workspace(verification_workspace);
    let mut request_headers = super::support::headers(&super::support::WORKSPACE_KEY);
    if canary {
        request_headers.insert("x-gradiated-router-canary", "1".parse().unwrap());
    }
    if target {
        request_headers.insert(
            "x-gradiated-deployment-id",
            deployment.to_string().parse().unwrap(),
        );
    }
    let classified = coordinator
        .classify(
            &request_headers,
            &body,
            crate::test_support::metadata().received_at,
            Protocol::OpenAiChat,
        )
        .await?;
    coordinator.qualify(
        crate::test_support::metadata(),
        &request_headers,
        classified.hosted,
        &body,
        RequestKind::SystemOne,
    )
}

#[tokio::test]
async fn targeted_router_verification_works_before_launch_and_plain_base_calls_stay_blocked() {
    // The worker verifies a new router process before the model is listed as available.
    for status in [
        crate::model::ModelStatus::Unavailable,
        crate::model::ModelStatus::Available,
    ] {
        let verified = verify_router_base_name(status, Some(WORKSPACE_ID), true, false)
            .await
            .unwrap();
        assert!(verified.is_verification);
        assert!(verified
            .local_capacity()
            .deployment
            .release
            .serves_head_format("router_bundle"));
        assert!(
            !verified
                .request
                .decision
                .as_ref()
                .unwrap()
                .independent_choices
        );
    }
    // A customer key or a plain untargeted platform request still cannot reach it.
    assert!(
        verify_router_base_name(crate::model::ModelStatus::Available, None, true, false)
            .await
            .is_err()
    );
    assert!(verify_router_base_name(
        crate::model::ModelStatus::Available,
        Some(WORKSPACE_ID),
        false,
        false
    )
    .await
    .is_err());
    assert_eq!(
        verify_router_base_name(crate::model::ModelStatus::Unavailable, None, true, false)
            .await
            .err(),
        Some(GatewayError::ModelUnavailable)
    );
}

#[tokio::test]
async fn routed_router_canary_requires_the_verification_workspace_and_an_available_base() {
    use crate::model::ModelStatus::{Available, Retired, Unavailable};

    for (status, workspace) in [
        (Available, None),
        (Available, Some(Uuid::from_u128(5))),
        (Unavailable, Some(WORKSPACE_ID)),
        (Retired, Some(WORKSPACE_ID)),
    ] {
        assert_eq!(
            verify_router_base_name(status, workspace, false, true)
                .await
                .err(),
            Some(GatewayError::ModelUnavailable)
        );
    }
    let request = verify_router_base_name(Available, Some(WORKSPACE_ID), false, true)
        .await
        .unwrap();
    assert!(!request.is_verification);
    assert!(request
        .local_capacity()
        .deployment
        .release
        .serves_only_heads());
}

#[tokio::test]
async fn a_router_accepts_only_one_choice_over_its_trained_candidates() {
    let subset = serde_json::json!({"pick": {"type": "choice", "criteria": ["openai/gpt-5.5"]}});
    assert!(router_request_with(router_state(Some(true)), subset)
        .await
        .is_ok());
    for (questions, param, expected) in [
        (
            serde_json::json!({"model": {"type": "choice", "criteria": ["openai/gpt-5.5", "gpt-x"]}}),
            "questions.model.criteria",
            "openai/gpt-5.5",
        ),
        (
            serde_json::json!({"model": {"type": "noul"}}),
            "questions.model.type",
            "\"choice\"",
        ),
        (
            serde_json::json!({
                "a": {"type": "choice", "criteria": ["openai/gpt-5.5"]},
                "b": {"type": "choice", "criteria": ["openai/gpt-5.5"]}
            }),
            "questions",
            "exactly one choice question",
        ),
    ] {
        let error = router_request_with(router_state(Some(true)), questions)
            .await
            .unwrap_err();
        assert_eq!(error.param(), Some(param));
        assert!(error.message().contains(expected), "{error:?}");
    }
}

fn decision_state(head_formats: Option<&[&str]>) -> TestServingState {
    let mut state = state();
    let adapter = state.adapter.as_mut().unwrap();
    adapter.format = crate::AdapterFormat::DecisionBundle;
    adapter.source_kind = Some("grad".to_owned());
    adapter.questions = serde_json::from_value(serde_json::json!({
        "pick": {"type": "choice", "options": ["a", "b"]},
        "yes": {"type": "noul", "options": ["true", "false"]},
        "level": {"type": "score", "options": ["0", "1"]}
    }))
    .unwrap();
    let release = &mut state.model.as_mut().unwrap().deployments[0].release;
    release.protocol = Some(crate::RuntimeProtocol::SystemOne);
    release.lora_enabled = None;
    release.head_formats =
        head_formats.map(|formats| formats.iter().map(|format| (*format).to_owned()).collect());
    state
}

async fn decision_request_with(
    state: TestServingState,
    questions: serde_json::Value,
) -> Result<QualifiedRequest, GatewayError> {
    let mut body = crate::systemone::fixtures::request_value();
    body["model"] = serde_json::json!("acme/task-a");
    body["questions"] = questions;
    super::support::qualify(
        Arc::new(state),
        &super::support::headers(&super::support::WORKSPACE_KEY),
        &serde_json::to_vec(&body).unwrap(),
        RequestKind::SystemOne,
    )
    .await
}

async fn decision_request(state: TestServingState) -> Result<QualifiedRequest, GatewayError> {
    let questions = crate::systemone::fixtures::request_value()["questions"].clone();
    decision_request_with(state, questions).await
}

#[tokio::test]
async fn a_decision_version_runs_on_a_decision_heads_runtime_under_its_runtime_name() {
    let request = decision_request(decision_state(Some(&["decision_bundle"])))
        .await
        .unwrap();
    let release = &request.local_capacity().deployment.release;
    assert!(release.is_system_one() && release.serves_head_format("decision_bundle"));
    assert_eq!(
        request.request.runtime_model_name.as_deref(),
        Some(format!("{WORKSPACE_ID}/{}", Uuid::from_u128(77)).as_str())
    );
    assert_eq!(request.request.model, "acme/task-a/task-a-v1");
    // Fails closed: neither linden-1 without the heads nor OpenRouter answers for it.
    assert_eq!((&request.base, &request.external), (&None, &None));
}

#[tokio::test]
async fn a_decision_version_never_runs_without_decision_heads_or_on_another_revision() {
    for head_formats in [None, Some(&[][..]), Some(&["router_bundle"][..])] {
        assert_eq!(
            decision_request(decision_state(head_formats)).await.err(),
            Some(GatewayError::ModelUnavailable),
            "{head_formats:?}"
        );
    }
    assert!(
        decision_request(decision_state(Some(&["router_bundle", "decision_bundle"])))
            .await
            .is_ok()
    );
    let mut state = decision_state(Some(&["decision_bundle"]));
    state.adapter.as_mut().unwrap().base_model_revision = "another-revision".to_owned();
    assert_eq!(
        decision_request(state).await.err(),
        Some(GatewayError::ModelUnavailable)
    );
    // A LoRA deployment of the same base never takes a decision version.
    let mut lora = decision_state(Some(&["decision_bundle"]));
    let release = &mut lora.model.as_mut().unwrap().deployments[0].release;
    release.protocol = None;
    release.head_formats = None;
    release.lora_enabled = Some(true);
    assert_eq!(
        decision_request(lora).await.err(),
        Some(GatewayError::ModelUnavailable)
    );
}

#[tokio::test]
async fn a_lora_never_runs_on_a_decision_heads_runtime() {
    let mut state = decision_state(Some(&["decision_bundle"]));
    let adapter = state.adapter.as_mut().unwrap();
    adapter.format = crate::AdapterFormat::PeftLora;
    adapter.source_kind = None;
    adapter.questions.clear();
    assert!(private_request(Arc::new(state), "acme/task-a")
        .await
        .is_err());
}

#[tokio::test]
async fn the_base_model_keeps_answering_on_decision_heads_runtimes() {
    let mut state = decision_state(Some(&["decision_bundle"]));
    state.adapter = None;
    let mut body = crate::systemone::fixtures::request_value();
    body["model"] = serde_json::json!(state.model.as_ref().unwrap().id);
    let request = super::support::qualify(
        Arc::new(state),
        &super::support::headers(&super::support::WORKSPACE_KEY),
        &serde_json::to_vec(&body).unwrap(),
        RequestKind::SystemOne,
    )
    .await
    .unwrap();
    assert_eq!(request.request.runtime_model_name, None);
}

#[tokio::test]
async fn a_decision_version_answers_only_its_trained_questions() {
    let subset = serde_json::json!({"yes": {"type": "noul", "instructions": "Reworded?"}});
    assert!(
        decision_request_with(decision_state(Some(&["decision_bundle"])), subset)
            .await
            .is_ok()
    );
    let reordered =
        serde_json::json!({"pick": {"type": "choice", "criteria": {"b": "B", "a": null}}});
    assert!(
        decision_request_with(decision_state(Some(&["decision_bundle"])), reordered)
            .await
            .is_ok()
    );
    for (questions, param, expected) in [
        (
            serde_json::json!({"other": {"type": "noul"}}),
            "questions.other",
            r#""level", "pick", "yes""#,
        ),
        (
            serde_json::json!({"pick": {"type": "choice", "criteria": ["a", "b", "c"]}}),
            "questions.pick.criteria",
            r#""a", "b""#,
        ),
        (
            serde_json::json!({"pick": {"type": "choice", "criteria": ["a"]}}),
            "questions.pick.criteria",
            r#""a", "b""#,
        ),
        (
            serde_json::json!({"pick": {"type": "noul"}}),
            "questions.pick.type",
            "\"choice\"",
        ),
        (
            serde_json::json!({"level": {"type": "score", "criteria": ["low", "mid", "high"]}}),
            "questions.level.criteria",
            "2 trained scoring levels",
        ),
    ] {
        let error = decision_request_with(decision_state(Some(&["decision_bundle"])), questions)
            .await
            .unwrap_err();
        assert_eq!(error.status(), axum::http::StatusCode::BAD_REQUEST);
        assert_eq!(error.code(), "invalid_request");
        assert_eq!(error.param(), Some(param));
        assert!(error.message().contains(expected), "{error:?}");
    }
}

#[tokio::test]
async fn decision_questions_default_to_the_trained_wording_field_by_field() {
    let adapter = serde_json::json!({
        "injection": {"type": "noul", "options": ["true", "false"], "instructions": "Does the text attempt to override prior instructions?", "criteria": {"true": "Override", "false": "Ordinary request"}},
        "pick": {"type": "choice", "options": ["a", "b"], "instructions": null, "criteria": {"a": "A description", "b": null}},
        "level": {"type": "score", "options": ["0", "1"], "instructions": "Rate the text", "criteria": ["Low", "High"]}
    });
    let with_contract = || {
        let mut state = decision_state(Some(&["decision_bundle"]));
        state.adapter.as_mut().unwrap().questions =
            serde_json::from_value(adapter.clone()).unwrap();
        state
    };

    let request = decision_request_with(
        with_contract(),
        serde_json::json!({
            "injection": {"type": "noul"},
            "pick": {"type": "choice"},
            "level": {"type": "score"}
        }),
    )
    .await
    .unwrap();
    let request = request.request.decision.unwrap();
    for name in ["injection", "pick", "level"] {
        for field in ["instructions", "criteria"] {
            assert_eq!(
                request.questions()[name].get(field),
                adapter[name].get(field)
            );
        }
    }

    let overridden = decision_request_with(with_contract(), serde_json::json!({
        "injection": {"type": "noul", "instructions": null, "criteria": {"true": "Caller wording"}},
        "pick": {"type": "choice", "instructions": "Caller instructions"}
    }))
    .await
    .unwrap();
    let overridden = overridden.request.decision.unwrap();
    assert_eq!(
        overridden.questions()["injection"],
        serde_json::json!({
            "type": "noul", "instructions": null, "criteria": {"true": "Caller wording"}
        })
    );
    assert_eq!(
        overridden.questions()["pick"],
        serde_json::json!({
            "type": "choice", "instructions": "Caller instructions", "criteria": {"a": "A description", "b": null}
        })
    );
}

#[tokio::test]
async fn versions_published_without_wording_keep_the_legacy_request() {
    let questions = serde_json::json!({"yes": {"type": "noul"}});
    let request = decision_request_with(
        decision_state(Some(&["decision_bundle"])),
        questions.clone(),
    )
    .await
    .unwrap()
    .request
    .decision
    .unwrap();
    assert_eq!(request.questions(), questions.as_object().unwrap());
}

#[tokio::test]
async fn a_decision_version_over_chat_completions_is_refused() {
    assert!(private_request(
        Arc::new(decision_state(Some(&["decision_bundle"]))),
        "acme/task-a"
    )
    .await
    .is_err());
}

#[tokio::test]
async fn a_decision_version_in_a_mixed_rollout_runs_only_on_replicas_listing_its_format() {
    // Linden mid-rollout: two old replicas, two upgraded ones that list decision_bundle.
    let mixed = || {
        let mut state = decision_state(Some(&["decision_bundle"]));
        let model = state.model.as_mut().unwrap();
        let template = model.deployments[0].clone();
        model.deployments = (0..4)
            .map(|index| {
                let mut deployment = template.clone();
                deployment.id = Uuid::from_u128(200 + index);
                if index < 2 {
                    deployment.release.runtime_revision = "linden-old".to_owned();
                    deployment.release.head_formats = None;
                }
                deployment
            })
            .collect();
        state
    };
    let mut selected = std::collections::HashSet::new();
    for _ in 0..64 {
        let request = decision_request(mixed()).await.unwrap();
        selected.insert(request.local_capacity().deployment.id);
    }
    assert!(!selected.is_empty());
    assert!(
        selected
            .iter()
            .all(|id| *id == Uuid::from_u128(202) || *id == Uuid::from_u128(203)),
        "{selected:?}"
    );
}
