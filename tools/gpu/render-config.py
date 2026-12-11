#!/usr/bin/env python3
import argparse
import hashlib
import importlib.util
import json
import math
import re
import sys
from textwrap import indent
from pathlib import Path
import uuid

import yaml

ROOT = Path(__file__).resolve().parents[2]
INFRA_ROOT = ROOT
KUBE = INFRA_ROOT / 'infra/environments/prod/us-east-1/kubernetes'
GPU = KUBE / 'gpu-inference'
# One directory per model; the gpu-models ApplicationSet makes an Argo
# application for each, so one model's sync never waits on another.
MODELS = GPU / 'models'
APPLICATIONS = KUBE / 'platform/gpu-models.yaml'


def set_infra_root(infra_root):
    global INFRA_ROOT, KUBE, GPU, MODELS, APPLICATIONS, REPLICA_RULES, TEMPLATES, OPS_MCP
    INFRA_ROOT = Path(infra_root).resolve()
    env_base = INFRA_ROOT / 'environments' if (INFRA_ROOT / 'environments').is_dir() else INFRA_ROOT / 'infra/environments'
    KUBE = env_base / 'prod/us-east-1/kubernetes'
    GPU = KUBE / 'gpu-inference'
    MODELS = GPU / 'models'
    APPLICATIONS = KUBE / 'platform/gpu-models.yaml'
    REPLICA_RULES = KUBE / 'workloads/observability/model-replica-rules.yaml'
    TEMPLATES = env_base / 'prod/runpod/templates.json'
    OPS_MCP = KUBE / 'operations/ops-mcp/workload.yaml'


# The Virtual Kubelet node label gradiated.com/provider of each GpuHost
# spec.provider.name, and the field naming the host at that provider.
PROVIDERS = {'runpod': 'podId', 'aws': 'ec2InstanceId', 'nebius': 'nebiusInstanceId'}
INDEPENDENT_MANAGEMENT_KEY = 'fleet.gradiated.com/independent-management-key'
ELASTIC_HOST_KEYS = 'gpu-elastic-host-keys'


# Field bounds are checked against the GpuHost CRD schema by
# tools/security/check_gpu_inference.py; this derives what the manifests need.
def inventory(documents):
    hosts, secrets, pods = [], [], set()
    for document in documents:
        if document.get('apiVersion') != 'fleet.gradiated.com/v1alpha1' or document.get('kind') != 'GpuHost':
            raise ValueError('hosts.yaml may only contain GpuHost objects')
        spec = document['spec']
        instance = str(uuid.UUID(spec['instanceId']))
        if instance != spec['instanceId'] or document['metadata']['name'] != 'gpu-' + instance:
            raise ValueError('A GpuHost must be named gpu-<canonical instance ID>')
        provider = spec['provider']['name']
        if provider not in PROVIDERS:
            raise ValueError(f'GpuHost provider must be one of {sorted(PROVIDERS)}')
        machine = (provider, spec['provider'][PROVIDERS[provider]])
        if any(host['instance_id'] == instance for host in hosts) or machine in pods:
            raise ValueError('GpuHost instance and pod IDs must be unique')
        pods.add(machine)
        capacity = spec['inventory']
        extra_taints = host_taints(spec)
        hosts.append({'instance_id': instance,
                      'endpoint': f'http://gpu-{instance}.tailscale-inference.svc.cluster.local:8888/_kubelet',
                      'token_file': f'/var/run/gradiated-host-keys/{instance}',
                      'gpu_count': capacity['gpuCount'], 'cpu': capacity['cpu'],
                      'memory_gib': capacity['memoryGiB'], 'gpu_product': capacity['gpuProduct'],
                      # RunPod is implied, so existing output is unchanged.
                      **({'provider': provider} if provider != 'runpod' else {}),
                      **({'extra_taints': extra_taints} if extra_taints else {})})
        secrets.append({'secretKey': instance, 'remoteRef': dict(spec['managementSecret'])})
    if not hosts:
        raise ValueError('GPU inventory cannot be empty')
    return hosts, secrets


def valid_label_key(key):
    label = r'[A-Za-z0-9](?:[A-Za-z0-9_.-]{0,61}[A-Za-z0-9])?'
    dns_label = r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
    parts = key.split('/')
    return (len(parts) <= 2 and re.fullmatch(label, parts[-1]) is not None
            and (len(parts) == 1 or (len(parts[0]) <= 253
                 and all(re.fullmatch(dns_label, segment) for segment in parts[0].split('.')))))


def host_taints(spec):
    taints = spec.get('extraTaints', [])
    if not isinstance(taints, list) or len(taints) > 16:
        raise ValueError('GpuHost extraTaints must be a list of at most 16 reservations')
    keys = {'gradiated.com/gpu'}
    label = r'[A-Za-z0-9](?:[A-Za-z0-9_.-]{0,61}[A-Za-z0-9])?'
    for item in taints:
        if (not isinstance(item, dict) or set(item) != {'key', 'value', 'effect'}
                or not all(isinstance(value, str) for value in item.values())
                or item['effect'] != 'NoSchedule' or not valid_label_key(item['key'])
                or item['key'].startswith(('node.kubernetes.io/', 'node.cloudprovider.kubernetes.io/'))
                or (item['value'] and not re.fullmatch(label, item['value'])) or item['key'] in keys):
            raise ValueError('GpuHost extraTaints require unique explicit key/value NoSchedule reservations')
        keys.add(item['key'])
    return [dict(item) for item in taints]


# models.json maps each public model to its minimum slots and its pools. A pool is
# one Rollout: one runtime release on one GPU type. A slot is one concurrent
# request a replica admits: its runtime's enforced active_requests, or the pool's
# slots for a runtime without one. Every pool scales on the same two signals;
# a pool may set its own utilization target and hold_minutes.
UTILIZATION = 0.7  # keep each model's in-flight requests at 70% of its slots
HOLD_MINUTES = 10  # how long a pool keeps capacity for its last peak
REFUSAL_SHARE = 0.05  # add a replica while our capacity refuses over 5% of requests
RESERVED = 'gradiated.com/reserved'
PROMETHEUS = 'http://observability-kube-prometh-prometheus.observability.svc:9090'
REPLICA_RULES = KUBE / 'workloads/observability/model-replica-rules.yaml'
NAME = re.compile(r'[a-z](?:[a-z0-9-]*[a-z0-9])?')
POOL_FIELDS = {'runtime', 'gpu', 'gpu_count', 'provider', 'reservation', 'elastic', 'spread', 'slots', 'max_replicas', 'mode', 'replicas',
               'utilization', 'hold_minutes',
               'progress_deadline_seconds', 'max_surge', 'max_unavailable', 'rolling_update', 'pause_before_promotion', 'labels', 'annotations'}
SERVING_ANNOTATIONS = {'gradiated.com/model-id', 'gradiated.com/release',
                       'gradiated.com/serving-model-id', 'gradiated.com/serving-mode'}


def count(value, minimum=0):
    return type(value) is int and value >= minimum


def plan(models, runtimes, hosts):
    """Validate models.json and derive every pool's slots, replica floor and fill position."""
    if not isinstance(models, dict) or not models:
        raise ValueError('models.json must map public model IDs to their pools')
    reserved = {}
    providers = {host['instance_id']: host.get('provider', 'runpod') for host in hosts}
    for host in hosts:
        for taint in host.get('extra_taints', []):
            if taint['key'] == RESERVED:
                reserved.setdefault(taint['value'], []).append(host['instance_id'])
    pools = {}
    for model_id, model in models.items():
        if not isinstance(model, dict) or set(model) != {'min_slots', 'pools'}:
            raise ValueError(f'Model {model_id} needs exactly min_slots and pools')
        if not count(model['min_slots']):
            raise ValueError(f'Model {model_id} min_slots must be a non-negative integer')
        if not isinstance(model['pools'], dict) or not model['pools']:
            raise ValueError(f'Model {model_id} needs at least one pool')
        # Production pools fill in the order they are listed: the floor first,
        # then demand, so earlier pools should be the cheaper slots.
        ahead, unfilled = [], model['min_slots']
        for name, pool in model['pools'].items():
            # The name becomes a directory and the gpu-model-<name> application,
            # which must stay a 63-character label.
            if len(name) > 53 or not NAME.fullmatch(name):
                raise ValueError('A pool name must be a DNS label of at most 53 characters: ' + repr(name))
            if name in pools:
                raise ValueError(f'Pool {name} appears under two models')
            if not isinstance(pool, dict) or not set(pool) <= POOL_FIELDS:
                raise ValueError(f'Pool {name} has unknown fields: {sorted(set(pool) - POOL_FIELDS)}')
            runtime = runtimes[pool['runtime']]
            if runtime.get('kind') == 'training':
                raise ValueError(f'Pool {name} cannot serve a training runtime')
            if runtime['model_id'] != model_id and runtime['model_id'] in models:
                raise ValueError(f'Pool {name} runs another public model')
            if 'gpu_products' in runtime and pool.get('gpu') not in runtime['gpu_products']:
                raise ValueError(f'Pool {name} runs on {pool.get("gpu")}, which its runtime\'s gpu_products leaves out')
            if runtime.get('active_requests') is None:
                slots = pool.get('slots')
                if not count(slots, 1):
                    raise ValueError(f'Pool {name} needs slots: its runtime enforces no active_requests')
            elif 'slots' in pool:
                raise ValueError(f'Pool {name} takes its slots from its runtime active_requests')
            else:
                slots = runtime['active_requests']
            mode = pool.get('mode', 'production')
            if mode == 'qualification':
                # Staged capacity: SDK-qualified but never routed, scaled or counted.
                if runtime['model_id'] == model_id:
                    raise ValueError(f'Qualification pool {name} needs a private runtime model ID')
                if 'max_replicas' in pool or not count(pool.get('replicas'), 1):
                    raise ValueError(f'Qualification pool {name} needs a fixed replicas count, not max_replicas')
                floor = maximum = pool['replicas']
            elif mode == 'production':
                maximum = pool.get('max_replicas')
                if 'replicas' in pool or not count(maximum):
                    raise ValueError(f'Production pool {name} needs max_replicas; min_slots sets its floor')
                floor = min(maximum, math.ceil(unfilled / slots))
                unfilled = max(0, unfilled - floor * slots)
            else:
                raise ValueError(f'Pool {name} mode must be production or qualification')
            # A pool may trade headroom for revenue per replica-hour: a higher
            # utilization target adds replicas later, a longer hold keeps them
            # through the gaps between bursts instead of restarting them.
            utilization = pool.get('utilization', UTILIZATION)
            if type(utilization) not in (int, float) or not 0.5 <= utilization <= 1.2:
                raise ValueError(f'Pool {name} utilization must be a number from 0.5 to 1.2')
            hold = pool.get('hold_minutes', HOLD_MINUTES)
            if not count(hold, 10) or hold > 120:
                raise ValueError(f'Pool {name} hold_minutes must be an integer from 10 to 120')
            # An elastic pool runs on machines the serving autoscaler rents, from any
            # provider. They are not in hosts.yaml; their reservation is the pool's.
            elastic = pool.get('elastic', False)
            if type(elastic) is not bool:
                raise ValueError(f'Pool {name} elastic must be a boolean')
            if elastic and ('reservation' not in pool or 'provider' in pool):
                raise ValueError(f'Elastic pool {name} needs a reservation and takes no provider')
            if elastic and (not NAME.fullmatch(str(pool['reservation'])) or pool['reservation'] in reserved):
                raise ValueError(f'Elastic pool {name} needs a DNS label reservation no host in hosts.yaml has')
            # Its pods choose hosts by GPU type, so an open host of that type would take them.
            if elastic and any(host.get('gpu_product') == pool.get('gpu') and not any(
                    taint['key'] == RESERVED for taint in host.get('extra_taints', [])) for host in hosts):
                raise ValueError(f'Elastic pool {name} would also run on an unreserved {pool["gpu"]} host in hosts.yaml')
            if not elastic and 'reservation' in pool and not reserved.get(pool['reservation']):
                raise ValueError(f'Pool {name} needs a host in hosts.yaml reserved for {pool["reservation"]!r}')
            # The hosts a pool runs on: RunPod unless it names another provider.
            provider = pool.get('provider', 'runpod')
            if provider not in PROVIDERS:
                raise ValueError(f'Pool {name} provider must be one of {sorted(PROVIDERS)}')
            if not elastic and 'reservation' in pool and any(providers[host] != provider for host in reserved[pool['reservation']]):
                raise ValueError(f'Pool {name} runs on {provider} hosts, but a host reserved for '
                                 f'{pool["reservation"]!r} is not one')
            pools[name] = {**pool, 'model': model_id, 'mode': mode, 'slots': slots, 'floor': floor,
                           'maximum': maximum, 'ahead': list(ahead),
                           'utilization': utilization, 'hold_minutes': hold,
                           'hosts': sorted(reserved.get(pool.get('reservation'), []))}
            if mode == 'production' and maximum:
                ahead.append((name, maximum, slots))
        if unfilled:
            raise ValueError(f'Model {model_id} min_slots exceeds what its production pools can hold')
        if not model['min_slots'] and any(runtimes[pool['runtime']]['release'].get('protocol') == 'system_one'
                                          for pool in model['pools'].values()):
            raise ValueError(f'Model {model_id} serves SystemOne, which OpenRouter cannot serve, so min_slots must be positive')
    return pools


GPU_SCHEDULER = 'gradiated-gpu'
# Weights follow measured GLM start savings: weights ~4 min of download, bundle ~1-2 min.
STARTUP_PARTS = [('weights', 15), ('bundle', 7)]


def rollout(name, pool, runtimes):
    if 'app.kubernetes.io/name' in pool.get('labels', {}):
        raise ValueError('The model identity label is reserved')
    if SERVING_ANNOTATIONS.intersection(pool.get('annotations', {})):
        raise ValueError('Model identity and serving annotations are reserved')
    if not count(pool.get('progress_deadline_seconds'), 1):
        raise ValueError('progress_deadline_seconds must be a positive integer')
    surge, unavailable = pool.get('max_surge', 1), pool.get('max_unavailable', 0)
    if not count(surge) or not count(unavailable) or surge + unavailable == 0:
        raise ValueError('max_surge and max_unavailable must be non-negative integers and not both zero')
    rolling = pool.get('rolling_update', False)
    if type(rolling) is not bool:
        raise ValueError('rolling_update must be a boolean')
    # A pool with no floor may hold only the replica its qualifying signal asks
    # for. A half-weight canary of one replica would also restart the previous
    # revision, so it moves straight to the new one and then qualifies it.
    rolling = rolling or not pool['floor']
    pause = pool.get('pause_before_promotion', False)
    if type(pause) is not bool or (pause and (rolling or pool['floor'] < 2)):
        raise ValueError('pause_before_promotion requires a half-weight rollout with at least two replicas')
    if not isinstance(pool.get('gpu'), str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,62}', pool['gpu']):
        raise ValueError('gpu must be the GPU product label of the hosts the pool runs on')
    runtime = runtimes[pool['runtime']]
    labels = {'app.kubernetes.io/name': name, **pool.get('labels', {})}
    annotations = {**pool.get('annotations', {}), 'gradiated.com/model-id': runtime['model_id'],
                   'gradiated.com/release': json.dumps(runtime['release'], separators=(',', ':'))}
    if runtime['model_id'] != pool['model']:
        # The worker routes a private runtime identity under its public model
        # only in production mode, so a qualification pool is never served.
        annotations['gradiated.com/serving-model-id'] = pool['model']
        annotations['gradiated.com/serving-mode'] = pool['mode']
    steps = [
        {'setWeight': 100 if rolling else 50},
        {'analysis': {'templates': [{'templateName': 'sdk-qualification'}], 'args': [
            {'name': 'app', 'value': name},
            {'name': 'hash', 'valueFrom': {'podTemplateHashValue': 'Latest'}}]}}
    ]
    if pause:
        steps.append({'pause': {}})
    if not rolling:
        steps.append({'setWeight': 100})
    if not pool['maximum']:
        # A switched-off pool has no pods to qualify, so the analysis would wait out
        # its 90 minutes and abort the Rollout on every template change. Its
        # revisions become stable at once; once max_replicas is raised the worker
        # still routes only pods that pass their own SDK qualification.
        steps = []
    elastic = pool.get('elastic', False)
    selector = {} if elastic else {'gradiated.com/provider': pool.get('provider', 'runpod')}
    selector['nvidia.com/gpu.product'] = pool['gpu']
    if 'gpu_count' in pool:
        if not count(pool['gpu_count'], 1):
            raise ValueError('gpu_count must be a positive integer')
        selector['nvidia.com/gpu.count'] = str(pool['gpu_count'])
    tolerations = [{'key': 'gradiated.com/gpu', 'operator': 'Equal', 'value': 'true', 'effect': 'NoSchedule'}]
    affinity = {}
    if elastic:
        tolerations.append({'key': RESERVED, 'operator': 'Equal', 'value': pool['reservation'], 'effect': 'NoSchedule'})
    if pool['hosts']:
        # A reservation both admits the pool to its hosts and keeps it on them.
        tolerations.append({'key': RESERVED, 'operator': 'Equal', 'value': pool['reservation'], 'effect': 'NoSchedule'})
        affinity['nodeAffinity'] = {'requiredDuringSchedulingIgnoredDuringExecution': {'nodeSelectorTerms': [
            {'matchExpressions': [{'key': 'gradiated.com/instance-id', 'operator': 'In', 'values': pool['hosts']}]}]}}
    elif re.fullmatch(r'[0-9a-f]{16}', pool['runtime'][:16]):
        # Prefer hosts that already hold this runtime's startup state, weighted by
        # the time each part saves a start. The gpu-controller labels only runtimes
        # keyed by a digest, as gradiated.com/<part>.<first 16 hex>.
        runtime_label = pool['runtime'][:16]
        affinity['nodeAffinity'] = {'preferredDuringSchedulingIgnoredDuringExecution': [
            {'weight': weight, 'preference': {'matchExpressions': [
                {'key': f'gradiated.com/{part}.{runtime_label}', 'operator': 'In', 'values': ['true']}]}}
            for part, weight in STARTUP_PARTS]}
    spread = pool.get('spread')
    term = {'topologyKey': 'kubernetes.io/hostname', 'labelSelector': {'matchLabels': {'app.kubernetes.io/name': name}}}
    if spread == 'required':
        affinity['podAntiAffinity'] = {'requiredDuringSchedulingIgnoredDuringExecution': [term]}
    elif spread == 'preferred':
        affinity['podAntiAffinity'] = {'preferredDuringSchedulingIgnoredDuringExecution': [
            {'weight': 100, 'podAffinityTerm': term}]}
    elif spread is not None:
        raise ValueError('spread must be required or preferred')
    limits = {'cpu': runtime['cpu'], 'memory': runtime['memory'], 'nvidia.com/gpu': str(runtime['gpus'])}
    pod = {
        'serviceAccountName': 'model-runtime', 'automountServiceAccountToken': False,
        'terminationGracePeriodSeconds': 750, 'nodeSelector': selector, 'tolerations': tolerations,
        'containers': [{'name': 'runtime', 'image': runtime['image'], 'resources': {
            'requests': {**limits, 'memory': runtime.get('request_memory', runtime['memory'])}, 'limits': limits}}]}
    if affinity:
        pod['affinity'] = affinity
    if not pool['hosts']:
        # Bin-packs GPUs so a small replica leaves larger hosts whole (gpu-scheduler.yaml).
        pod['schedulerName'] = GPU_SCHEDULER
    metadata = {'name': name, 'namespace': 'gpu-inference'}
    if not pool['maximum']:
        # Argo holds a switched-off pool at zero; otherwise KEDA owns replicas.
        metadata['annotations'] = {'gradiated.com/paused-replicas': '0'}
    return {
        'apiVersion': 'argoproj.io/v1alpha1', 'kind': 'Rollout', 'metadata': metadata,
        'spec': {'replicas': pool['floor'], 'progressDeadlineSeconds': pool['progress_deadline_seconds'],
                 'progressDeadlineAbort': True,
                 'strategy': {'canary': {'maxSurge': surge, 'maxUnavailable': unavailable, 'steps': steps}},
                 'selector': {'matchLabels': labels},
                 'template': {'metadata': {'labels': labels, 'annotations': annotations}, 'spec': pod}}}


GLM_SGLANG_CONFIG = ROOT / 'product/inference/runtimes/glm-sglang/config.py'
DEEPSEEK_SGLANG_CONFIG = ROOT / 'product/inference/runtimes/deepseek-sglang/config.py'


def load_config(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    config = importlib.util.module_from_spec(spec)
    # Rendering must not leave bytecode beside the launcher source.
    written, sys.dont_write_bytecode = sys.dont_write_bytecode, True
    try:
        spec.loader.exec_module(config)
    finally:
        sys.dont_write_bytecode = written
    return config


def glm_sglang_profiles():
    return load_config('glm_sglang_config', GLM_SGLANG_CONFIG).PROFILES


def validate_active_requests(pools, runtimes, profiles):
    # Desmond reports this limit, the gateway weights routing by it and the
    # autoscaler counts it as the replica's slots, so it must be the limit the
    # runtime enforces. A declared value that drifted from the launcher is how
    # the earlier maximum_concurrency field went wrong.
    for key, runtime in runtimes.items():
        limit = runtime.get('active_requests')
        if 'active_requests' in runtime and (type(limit) is not int or not 1 <= limit <= 4096):
            raise ValueError(f'Runtime release {key} active_requests must be an integer from 1 to 4096')
    deepseek = None
    for name, pool in pools.items():
        runtime = runtimes[pool['runtime']]
        if runtime['image'].startswith('gradiated/deepseek-sglang-bundle@'):
            if deepseek is None:
                deepseek = load_config('deepseek_sglang_config', DEEPSEEK_SGLANG_CONFIG).PROFILES
            enforced = [profile['active_requests'] for profile in deepseek.values() if profile['gpu_product'] == pool['gpu']]
            if len(enforced) != 1 or runtime.get('active_requests') != enforced[0]:
                raise ValueError(f'Pool {name} runtime active_requests must equal its DeepSeek launcher profile')
            continue
        if not runtime['image'].startswith('gradiated/glm-sglang-bundle@'):
            continue
        selected = runtime.get('environment', {}).get('GLM_SGLANG_PROFILE')
        matching = [profile for profile_name, profile in profiles.items()
                    if profile_name == selected or (selected is None and profile['gpu_product'] == pool['gpu'])]
        if len(matching) != 1:
            raise ValueError(f'Pool {name} has no single GLM SGLang profile for its GPU')
        enforced = matching[0]['active_requests']
        if runtime.get('active_requests') != enforced:
            raise ValueError(f'Pool {name} runtime active_requests must equal its launcher profile, {enforced}')


def validate_cartridges(runtimes):
    # The DeepSeek runtime sizes its cartridge pool whenever LORA_ENABLED is set; the release flag
    # only lets the gateway route cartridges there, so it may be off while the pool exists.
    for key, runtime in runtimes.items():
        if 'cartridge_enabled' not in runtime['release']:
            continue
        if not runtime['image'].startswith('gradiated/deepseek-sglang-bundle@'):
            raise ValueError(f'Runtime release {key} cannot serve cartridges; only DeepSeek SGLang can')
        if runtime['release']['cartridge_enabled'] and (
                runtime['release'].get('lora_enabled') is not True
                or runtime.get('environment', {}).get('LORA_ENABLED') != 'true'):
            raise ValueError(f'Runtime release {key} serves cartridges only with lora_enabled and LORA_ENABLED')


def disruption_budget(name, pool):
    # Voluntary disruptions, such as a host drain, take one replica below the floor at most.
    return {'apiVersion': 'policy/v1', 'kind': 'PodDisruptionBudget',
            'metadata': {'name': name, 'namespace': 'gpu-inference'},
            'spec': {'minAvailable': pool['floor'] - 1,
                     'selector': {'matchLabels': {'app.kubernetes.io/name': name}}}}


def desired_replicas(name):
    return f'max(rollout_info_replicas_desired{{namespace="gpu-inference",name="{name}"}})'


def ready_replicas(name):
    return f'max(rollout_info_replicas_available{{namespace="gpu-inference",name="{name}"}})'


def scaling_queries(name, pool):
    """The signals a pool scales on, in slots for this pool to supply."""
    model = 'model=' + json.dumps(pool['model'])
    # The model's slot need at the target utilization, less what the pools
    # ahead of this one serve. A pool ahead still growing counts at its
    # maximum; once it requests its maximum only its ready replicas count, so
    # demand it cannot place or serve passes on.
    busy = f'(max(gradiated:model_busy_slots{{{model}}}) or (0 * sum(gradiated:autoscaling_demand{{service="gateway"}})))'
    need = f'{busy} / {pool["utilization"]}' + ''.join(
        f' - (({ready_replicas(other)} * {slots} and on() ({desired_replicas(other)} >= {maximum}))'
        f' or vector({maximum * slots}))' for other, maximum, slots in pool['ahead'])
    # While refusals exceed their share, ask for one replica more than are
    # ready, so capacity grows one replica at a time as each finishes loading.
    # Above ten replicas ask for 10% more, past the HPA's 10% tolerance. A pool
    # steps up only once every pool ahead of it requests its maximum, so a pool
    # that cannot place its replicas hands demand on.
    ready = ready_replicas(name)
    step = f'({ready} + 1 + floor({ready} / 10)) * {pool["slots"]}'
    full = ''.join(f' and on() ({desired_replicas(other)} >= {maximum})' for other, maximum, _ in pool['ahead'])
    refusing = f'(gradiated:model_capacity_refusal_ratio{{{model}}} > {REFUSAL_SHARE})'
    # While a replica of this pool drains it can still hold its GPUs, so hold
    # the replicas that are not terminating and remove the next only once it
    # has gone. Both counts come from one kube-state-metrics scrape; the
    # Rollout's desired count lags it and would re-add the replica just removed.
    pods = f'namespace="gpu-inference",pod=~"{name}-[a-z0-9]+-[a-z0-9]+"'
    # Failed or Succeeded pods awaiting garbage collection are not replicas.
    active = f'(kube_pod_status_phase{{{pods},phase=~"Pending|Running"}} == 1)'
    deleting = f'kube_pod_deletion_timestamp{{{pods}}}'
    staying = f'count({active} unless on(pod) {deleting})'
    draining = f'(count({deleting} and on(pod) {active}) > 0)'
    # Each scaling signal keeps its peak for the pool's hold (ten minutes by
    # default): scale-up follows at once, scale-down only after that many quiet
    # minutes. Kept here, not in the HPA window, so a draining hold does not
    # restart the wait.
    hold = f'[{pool["hold_minutes"]}m:30s]'
    signals = {'utilization': f'max_over_time(clamp_min({need}, 0){hold})',
               'refusals': f'max_over_time((({step} and on() {refusing}{full}) or vector(0)){hold})',
               'draining': f'(({staying} * {pool["slots"]} and on() {draining}) or vector(0))'}
    if not pool['floor']:
        # A pool with no floor may be at zero replicas when a new revision lands,
        # leaving its canary analysis nothing to qualify. While the Rollout updates,
        # ask for one replica: at zero stable replicas Argo places it on the
        # canary, which must pass SDK qualification. If no host can take it, the
        # analysis times out and the Rollout aborts. The usual cooldown returns an
        # idle pool to zero afterwards.
        updating = (f'max(rollout_info{{namespace="gpu-inference",name="{name}",'
                    f'phase=~"Progressing|Paused"}})')
        signals['qualifying'] = f'(({updating} * {pool["slots"]}) or vector(0))'
    return signals


def autoscaler(name, pool):
    health = 'gradiated:autoscaling_demand{service="gateway"}'
    # Missing or stale gateway telemetry yields no sample, so KEDA falls back
    # and holds the current count instead of reading load as zero.
    fresh = f'({health} and (timestamp({health}) > time() - 45))'
    return {
        'apiVersion': 'keda.sh/v1alpha1', 'kind': 'ScaledObject',
        'metadata': {'name': name, 'namespace': 'gpu-inference',
                     'annotations': {'argocd.argoproj.io/sync-options': 'SkipDryRunOnMissingResource=true'}},
        'spec': {
            'scaleTargetRef': {'apiVersion': 'argoproj.io/v1alpha1', 'kind': 'Rollout', 'name': name},
            # A pool scales to zero only after half an hour without demand.
            'pollingInterval': 15, 'cooldownPeriod': 1800,
            'minReplicaCount': pool['floor'], 'maxReplicaCount': pool['maximum'],
            'fallback': {'failureThreshold': 3, 'replicas': pool['floor'], 'behavior': 'currentReplicasIfHigher'},
            'advanced': {'restoreToOriginalReplicaCount': False, 'horizontalPodAutoscalerConfig': {'behavior': {
                # Starts take minutes, so add every replica the signals ask for at once.
                'scaleUp': {'stabilizationWindowSeconds': 0, 'selectPolicy': 'Max', 'policies': [
                    {'type': 'Percent', 'value': 100, 'periodSeconds': 15}, {'type': 'Pods', 'value': 4, 'periodSeconds': 15}]},
                # One replica at a time: the draining signal holds the count
                # until the last removed replica has gone.
                'scaleDown': {'stabilizationWindowSeconds': 60, 'policies': [{'type': 'Pods', 'value': 1, 'periodSeconds': 60}]}}}},
            'triggers': [{'type': 'prometheus', 'name': signal, 'metricType': 'AverageValue', 'metadata': {
                'serverAddress': PROMETHEUS, 'query': f'{query} and on() {fresh}',
                'threshold': str(pool['slots']), 'ignoreNullValues': 'false'}}
                for signal, query in scaling_queries(name, pool).items()]}}


def replica_rules(pools):
    """Per-pool replica targets for the model availability alerts."""
    rules = []
    for name, pool in pools.items():
        production = pool['mode'] == 'production'
        serving = production and pool['maximum']
        # A rollout may take max_unavailable replicas below the floor while it
        # replaces them, but a pool with a floor always needs one ready replica.
        minimum = max(pool['floor'] - pool.get('max_unavailable', 0), min(pool['floor'], 1)) if serving else 0
        labels = {'model': pool['model'], 'rollout': name}
        rules += [
            {'record': 'gradiated_model_desired_replicas', 'labels': dict(labels),
             'expr': f'{desired_replicas(name)} or vector({pool["floor"]})' if serving else 'vector(0)'},
            {'record': 'gradiated_model_minimum_replicas', 'labels': dict(labels),
             'expr': f'vector({minimum})'},
            # The slots ready replicas offer, for dashboards of slot utilization. A
            # switched-off pool keeps reporting replicas its Rollout still counts as
            # available; a pod stops counting once it starts draining.
            {'record': 'gradiated_model_ready_slots', 'labels': dict(labels),
             'expr': f'({ready_replicas(name)} or vector(0)) * {pool["slots"]}' if production else 'vector(0)'}]
    return {'apiVersion': 'monitoring.coreos.com/v1', 'kind': 'PrometheusRule',
            'metadata': {'name': 'gradiated-model-replicas', 'labels': {'release': 'observability'}},
            'spec': {'groups': [{'name': 'gradiated.models.desired', 'rules': rules}]}}


def model_outputs(models, runtimes, hosts):
    pools = plan(models, runtimes, hosts)
    validate_active_requests(pools, runtimes, glm_sglang_profiles())
    validate_cartridges(runtimes)
    outputs = {}
    for name, pool in pools.items():
        documents = [rollout(name, pool, runtimes)]
        if pool['mode'] == 'production' and pool['floor'] >= 2:
            documents.append(disruption_budget(name, pool))
        # A switched-off pool has no pods and no autoscaler. A qualification
        # pool keeps one at its fixed count so the fleet operator can surge it
        # during a host re-image like any other pool.
        if pool['maximum']:
            documents.append(autoscaler(name, pool))
        outputs[MODELS / name / f'{name}.yaml'] = documents
    outputs[REPLICA_RULES] = [replica_rules(pools)]
    return pools, outputs


def node_names(documents):
    return [name for resource in documents
            if resource['kind'] == 'ClusterRole' and resource['metadata']['name'] == 'gpu-controller-nodes'
            for rule in resource['rules'] for name in rule.get('resourceNames', [])]


IMAGE = re.compile(r'\d{12}\.dkr\.ecr\.[a-z0-9-]+\.amazonaws\.com/[a-z0-9/._-]+:gpu-base-inputs-[0-9a-f]{64}')
# AWS hosts pull with their own ECR credentials, so they can also run a build by digest.
AWS_IMAGE = re.compile(r'(?P<repository>\d{12}\.dkr\.ecr\.[a-z0-9-]+\.amazonaws\.com/[a-z0-9/._-]+)'
                       r'(:gpu-base-inputs-[0-9a-f]{64}|@sha256:[0-9a-f]{64})')
TEMPLATES = ROOT / 'infra/environments/prod/runpod/templates.json'
RUNTIMES = ROOT / 'product/inference/gpu/runtimes.json'
OPS_MCP = KUBE / 'operations/ops-mcp/workload.yaml'


def validate_pins(pins):
    # RunPod pulls only by tag; imageDigest records the build the tag names.
    # awsImage, in the same repository, is what AWS hosts run instead.
    aws = AWS_IMAGE.fullmatch(pins.get('awsImage', pins['image']))
    if (set(pins) - {'awsImage'} != {'image', 'imageDigest', 'hostBundle'} or
            set(pins['hostBundle']) != {'sha256', 'baseId'} or
            not aws or not pins['image'].startswith(aws['repository'] + ':') or
            not IMAGE.fullmatch(pins['image']) or not re.fullmatch('sha256:[0-9a-f]{64}', pins['imageDigest']) or
            not re.fullmatch('[0-9a-f]{64}', pins['hostBundle']['sha256']) or
            not re.fullmatch('[A-Za-z0-9._-]{1,64}', pins['hostBundle']['baseId'])):
        raise ValueError('Invalid GPU fleet pins')


def validate_bundles(runtimes, base_id):
    # A host runs the bundle each release built for its own base, so a base
    # can be pinned only once every release has a bundle for it. Bundles for
    # older bases stay until no host runs them.
    for key, runtime in runtimes.items():
        bundles = runtime.get('bundles')
        if (not isinstance(bundles, dict) or not bundles or
                not all(re.fullmatch('[A-Za-z0-9._-]{1,64}', base) and isinstance(digest, str) and
                        re.fullmatch('[0-9a-f]{64}', digest) for base, digest in bundles.items())):
            raise ValueError(f'Runtime release {key} needs a bundles map from base ID to bundle digest')
        if base_id not in bundles:
            raise ValueError(f'Runtime release {key} has no bundle for the pinned base {base_id}')
        products = runtime.get('gpu_products', ['any'])
        if not isinstance(products, list) or not products or not all(isinstance(product, str) and product for product in products):
            raise ValueError(f'Runtime release {key} gpu_products must list GPU products')


def pinned_copies(pins):
    """The RunPod template and ops-mcp's enrollment settings, derived from the pins."""
    templates = json.loads(TEMPLATES.read_text())
    templates['image'] = pins['image']
    workload = OPS_MCP.read_text()
    for name, value in (('GPU_BASE_IMAGE', pins['image']),
                        ('AWS_GPU_BASE_IMAGE', pins.get('awsImage', pins['image'])),
                        ('GPU_HOST_BOOTSTRAP_SHA256', pins['hostBundle']['sha256']),
                        ('GPU_HOST_BOOTSTRAP_BASE_ID', pins['hostBundle']['baseId'])):
        pattern = re.compile(rf'(- name: {name}\n\s+value: )\S+')
        if len(pattern.findall(workload)) != 1:
            raise ValueError(f'{OPS_MCP} must set {name} exactly once')
        workload = pattern.sub(lambda match: match.group(1) + value, workload)
    return {TEMPLATES: json.dumps(templates, indent=2) + '\n', OPS_MCP: workload}


def management_key_volume(credentials):
    shared = credentials[1]['spec']['target']['name']
    # First, so a fixed host's key always wins over one the serving autoscaler
    # wrote: every elastic host's key is in this Secret, so a new machine never
    # changes a pod template.
    sources = [{'secret': {'name': ELASTIC_HOST_KEYS, 'optional': True}}, {'secret': {'name': shared}}]
    sources.extend({'secret': {'name': resource['spec']['target']['name'], 'optional': True}}
                   for resource in credentials[2:])
    return {'name': 'keys', 'projected': {'defaultMode': 288, 'sources': sources}}


def fleet_key_manifest(path, credentials):
    # Only the keys volume is generated. Keep the rest of the manifest,
    # including its comments, editable.
    volume = indent(yaml.safe_dump([management_key_volume(credentials)], sort_keys=False), ' ' * 6)
    content, count = re.subn(r'^      - name: keys\n(?:^ {8}[^\n]*\n)+', volume,
                             path.read_text(), flags=re.MULTILINE)
    if count != 1:
        raise ValueError(f'{path} must contain exactly one keys volume')
    return content


def render(retire=()):
    documents = [item for item in yaml.safe_load_all((GPU / 'hosts.yaml').read_text()) if item]
    hosts, secrets = inventory(documents)
    independent_keys = {host['spec']['instanceId'] for host in documents
                        if host['metadata'].get('annotations', {}).get(INDEPENDENT_MANAGEMENT_KEY) == 'true'}
    runtimes = json.loads(RUNTIMES.read_text())
    controller = list(yaml.safe_load_all((GPU / 'controller.yaml').read_text()))
    pins = json.loads((GPU / 'pins.json').read_text())
    validate_pins(pins)
    validate_bundles(runtimes, pins['hostBundle']['baseId'])
    # The controller reads its hosts from GpuHost objects; the list here is for a
    # controller old enough to need it. Only the runtime catalogue is hashed into
    # the pod template, so a change to the host list does not roll the controller.
    def encode(value):
        return json.dumps(value, separators=(',', ':'))
    controller[0]['data']['hosts.json'] = encode(
        {'namespace': 'gpu-inference', 'hosts': hosts, 'runtimes': runtimes}) + '\n'
    controller[1]['spec']['template']['metadata']['annotations']['gradiated.com/host-inventory'] = hashlib.sha256(
        encode(runtimes).encode()).hexdigest()
    rbac = list(yaml.safe_load_all((GPU / 'rbac.yaml').read_text()))
    credentials = list(yaml.safe_load_all((GPU / 'credentials.yaml').read_text()))
    # Retiring has two steps. Removing a host from hosts.yaml stops Argo wanting
    # its GpuHost, but the host keeps its node permissions and management key so
    # it can still be drained after `kubectl delete gpuhost`; --retire drops them
    # once the GpuHost is gone.
    listed = {host['instance_id'] for host in hosts}
    retiring = [name.removeprefix('gpu-') for name in node_names(rbac)
                if name.removeprefix('gpu-') not in listed and name.removeprefix('gpu-') not in retire]
    store, shared_keys, *host_keys = credentials
    secrets += [entry for entry in shared_keys['spec'].get('data', []) if entry['secretKey'] in retiring]
    retiring_keys = [resource for resource in host_keys
                     if resource['spec']['data'][0]['secretKey'] in retiring]
    names = ['gpu-' + instance for instance in [host['instance_id'] for host in hosts] + retiring]
    for resource in rbac:
        # gpu-fleet-nodes lets the operator cordon a GPU node it is draining, and no other node.
        if resource['metadata']['name'] in ('gpu-controller-nodes', 'gpu-controller-leases', 'gpu-fleet-nodes') and 'rules' in resource:
            for rule in resource['rules']:
                if 'resourceNames' in rule:
                    rule['resourceNames'] = names
    shared_keys['spec'].pop('dataFrom', None)
    shared_keys['spec']['data'] = [entry for entry in secrets if entry['secretKey'] not in independent_keys]
    # Enrollment creates each key serially. A missing key must not block a
    # different host's Secret or prevent either deployment from starting.
    credentials = [store, shared_keys]
    for entry in secrets:
        if entry['secretKey'] not in independent_keys:
            continue
        name = 'gpu-host-' + entry['secretKey']
        credentials.append({
            'apiVersion': shared_keys['apiVersion'],
            'kind': 'ExternalSecret',
            'metadata': {'name': name, 'namespace': shared_keys['metadata']['namespace']},
            'spec': {
                'refreshInterval': shared_keys['spec']['refreshInterval'],
                'secretStoreRef': shared_keys['spec']['secretStoreRef'],
                'target': {'name': name, 'creationPolicy': 'Owner'},
                'data': [entry],
            },
        })
    credentials.extend(retiring_keys)
    volumes = controller[1]['spec']['template']['spec']['volumes']
    keys_index, = (index for index, volume in enumerate(volumes) if volume['name'] == 'keys')
    volumes[keys_index] = management_key_volume(credentials)
    fleet_pins = [{'apiVersion': 'v1', 'kind': 'ConfigMap',
                   'metadata': {'name': 'gpu-fleet-pins', 'namespace': 'gpu-inference'},
                   'data': {'pins.json': json.dumps(pins, indent=2) + '\n'}}]
    outputs = {GPU / 'controller.yaml': controller, GPU / 'rbac.yaml': rbac, GPU / 'credentials.yaml': credentials,
               GPU / 'gpu-fleet-pins.yaml': fleet_pins}
    pools, rendered = model_outputs(json.loads((GPU / 'models.json').read_text()), runtimes, hosts)
    outputs.update(rendered)
    # One Argo application per pool, named after the pool. A list generator
    # rather than a git directory generator: listing directories makes Argo
    # check out the repository with its submodules, and the private autotrain
    # submodule cannot be fetched there.
    applications = yaml.safe_load(APPLICATIONS.read_text())
    applications['spec']['generators'] = [{'list': {'elements': [{'model': name} for name in sorted(pools)]}}]
    outputs[APPLICATIONS] = [applications]
    return outputs


def retired_outputs(outputs):
    return set(MODELS.glob('*/*.yaml')) - set(outputs)


def main():
    parser = argparse.ArgumentParser(description='Render GPU controller inventory and model Rollouts from hosts.yaml and models.json.')
    parser.add_argument('--check', action='store_true')
    parser.add_argument('--retire', action='append', default=[], metavar='INSTANCE_ID',
                        help='drop the access of a host removed from hosts.yaml whose GpuHost is gone')
    parser.add_argument('--infra-root', type=Path, default=None,
                        help='infrastructure checkout holding infra/ manifests when separate from product source')
    args = parser.parse_args()
    if args.infra_root is not None:
        set_infra_root(args.infra_root)
    outputs = render(set(args.retire))
    obsolete = retired_outputs(outputs)
    if obsolete:
        # The gpu-models ApplicationSet keeps a removed model's resources serving.
        names = sorted(path.parent.name for path in obsolete)
        raise SystemExit('Models removed from models.json still have manifests: ' + ', '.join(names) + '. '
                         'Delete their directories under gpu-inference/models/ in the same change and merge it. '
                         'Once Argo has deleted ' + ', '.join(f'gpu-model-{name}' for name in names)
                         + ' (their resources keep running), run '
                         + '; '.join(f'kubectl -n gpu-inference delete rollout,scaledobject,poddisruptionbudget {name}' for name in names)
                         + '.')
    stale = []
    text_outputs = pinned_copies(json.loads((GPU / 'pins.json').read_text()))
    fleet = GPU / 'gpu-fleet.yaml'
    text_outputs[fleet] = fleet_key_manifest(fleet, outputs[GPU / 'credentials.yaml'])
    for path, content in text_outputs.items():
        if args.check:
            if path.read_text() != content:
                stale.append(str(path.relative_to(INFRA_ROOT)))
        else:
            path.write_text(content)
    for path, documents in outputs.items():
        content = ('# One Argo application per model pool from one template. The pool list is generated by\n'
                   '# tools/gpu/render-config.py from models.json; other fields are editable. Deleting an\n'
                   "# application keeps its Rollout serving (preserveResourcesOnDeletion).\n"
                   if path == APPLICATIONS else
                   '# Inventory fields generated by tools/gpu/render-config.py; other fields are editable.\n'
                   if path.name in ('controller.yaml', 'rbac.yaml', 'credentials.yaml')
                   else '# Generated by tools/gpu/render-config.py; edit hosts.yaml, models.json, pins.json or runtimes.json.\n')
        content += yaml.safe_dump_all(documents, sort_keys=False, width=120)
        if args.check:
            if not path.exists() or path.read_text() != content:
                stale.append(str(path.relative_to(INFRA_ROOT)))
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(content)
    if stale:
        raise SystemExit('GPU manifests are stale; run python3 tools/gpu/render-config.py:\n' + '\n'.join(stale))


if __name__ == '__main__':
    main()
