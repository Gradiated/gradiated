package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/virtual-kubelet/virtual-kubelet/errdefs"
	"github.com/virtual-kubelet/virtual-kubelet/node"
	coordination "k8s.io/api/coordination/v1"
	v1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/api/resource"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/fields"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/apimachinery/pkg/util/uuid"
	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/informers"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/kubernetes/scheme"
	typedv1 "k8s.io/client-go/kubernetes/typed/core/v1"
	corelisters "k8s.io/client-go/listers/core/v1"
	"k8s.io/client-go/rest"
	"k8s.io/client-go/tools/clientcmd"
	"k8s.io/client-go/tools/leaderelection"
	"k8s.io/client-go/tools/leaderelection/resourcelock"
	"k8s.io/client-go/tools/record"
	"k8s.io/client-go/util/workqueue"
)

type host struct {
	Runtimes   json.RawMessage `json:"-"`
	InstanceID string          `json:"instance_id"`
	Provider   string          `json:"provider"`
	Endpoint   string          `json:"endpoint"`
	TokenFile  string          `json:"token_file"`
	GPUCount   int64           `json:"gpu_count"`
	// Pods that may share each GPU; 0 means 1.
	GPUSlots    int64      `json:"gpu_slots,omitempty"`
	CPU         int64      `json:"cpu"`
	MemoryGiB   int64      `json:"memory_gib"`
	GPUProduct  string     `json:"gpu_product"`
	FaultDomain string     `json:"fault_domain,omitempty"`
	ExtraTaints hostTaints `json:"extra_taints,omitempty"`
}

// Hosts and their host bundles come from GpuHost objects; the ConfigMap
// carries the runtimes.
type configuration struct {
	Runtimes  json.RawMessage `json:"runtimes"`
	Namespace string          `json:"namespace"`
}
type provider struct {
	host   host
	fence  *hostFence
	source corelisters.PodLister
	client typedv1.CoreV1Interface
	mu     sync.Mutex
	pods   map[string]*v1.Pod
	node   *v1.Node
	// Whether the host's agent said, when last pinged, that pods can share a GPU.
	sharesGPUs atomic.Bool
}

type statusPods struct{ typedv1.PodInterface }

func (p statusPods) UpdateStatus(ctx context.Context, pod *v1.Pod, _ metav1.UpdateOptions) (*v1.Pod, error) {
	// Transient provider failures must not complete restartPolicy: Never Jobs.
	if pod.Status.Reason == "ProviderFailed" && strings.HasPrefix(pod.Status.Message, "host temporarily unavailable:") {
		pod = pod.DeepCopy()
		pod.Status.Phase = v1.PodPending
		pod.Status.Reason = "WaitingForHost"
	}
	// Virtual Kubelet's full-object status writes also overwrite rollout annotations.
	patch, err := json.Marshal([]map[string]any{
		{"op": "test", "path": "/metadata/uid", "value": pod.UID},
		{"op": "add", "path": "/status", "value": pod.Status},
	})
	if err != nil {
		return nil, err
	}
	return p.Patch(ctx, pod.Name, types.JSONPatchType, patch, metav1.PatchOptions{}, "status")
}

type statusClient struct{ typedv1.CoreV1Interface }

func (c statusClient) Pods(namespace string) typedv1.PodInterface {
	return statusPods{c.CoreV1Interface.Pods(namespace)}
}

var hostClient = &http.Client{CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
	return fmt.Errorf("host redirects are unsupported")
}}

func retryHostOperation(_ context.Context, _ string, _ int, _ time.Time, err error) (*time.Duration, error) {
	if errdefs.IsInvalidInput(err) {
		return nil, err
	}
	delay := 10 * time.Second
	return &delay, nil
}

func (p *provider) call(ctx context.Context, operation string, uid string, pod *v1.Pod, result any) error {
	payload := map[string]any{"operation": operation, "uid": uid, "pod": pod}
	if operation == "configure" {
		payload["runtimes"] = p.host.Runtimes
	}
	return p.fenced(ctx, payload, result)
}

// fenced sends an operation with this leader's fencing generation. When the
// host rejects it as stale, the leader re-claims a host that was reset and
// retries once; see hostFence.reclaim.
func (p *provider) fenced(ctx context.Context, payload map[string]any, result any) error {
	epoch, term := p.fence.current()
	payload["epoch"], payload["term"] = epoch, term
	err := p.callPayload(ctx, payload, result)
	var stale *staleFenceError
	if !errors.As(err, &stale) {
		return err
	}
	if err = p.fence.reclaim(ctx, epoch, stale); err != nil {
		return err
	}
	payload["epoch"], payload["term"] = p.fence.current()
	return p.callPayload(ctx, payload, result)
}

func (p *provider) callPayload(ctx context.Context, payload map[string]any, result any) error {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	operation := payload["operation"]
	body, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.host.Endpoint, bytes.NewReader(body))
	if err != nil {
		return err
	}
	token, err := os.ReadFile(p.host.TokenFile)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(string(token)))
	req.Header.Set("Content-Type", "application/json")
	response, err := hostClient.Do(req)
	if err != nil {
		return fmt.Errorf("host temporarily unavailable: %w", err)
	}
	defer response.Body.Close()
	if response.StatusCode == http.StatusNotFound {
		var failure struct {
			Error string `json:"error"`
		}
		if json.NewDecoder(io.LimitReader(response.Body, 1024)).Decode(&failure) == nil && failure.Error == "unknown_pod" {
			return errdefs.NotFoundf("host has no record of the pod for operation %s", operation)
		}
	}
	if response.StatusCode == http.StatusConflict {
		var failure struct {
			Error string `json:"error"`
		}
		if json.NewDecoder(io.LimitReader(response.Body, 1024)).Decode(&failure) == nil && failure.Error == "stale_epoch" {
			return &staleFenceError{operation: operation}
		}
	}
	if response.StatusCode >= 500 {
		return fmt.Errorf("host temporarily unavailable: operation %s returned %d", operation, response.StatusCode)
	}
	if response.StatusCode != 200 {
		return errdefs.InvalidInputf("host operation %s returned %d", operation, response.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(response.Body, 1024*1024)).Decode(result)
}
func (p *provider) CreatePod(ctx context.Context, pod *v1.Pod) error {
	original, err := p.source.Pods(pod.Namespace).Get(pod.Name)
	if err != nil {
		return err
	}
	pod = original.DeepCopy()
	if len(pod.Spec.Containers) != 1 || len(pod.Spec.Volumes) > 0 || len(pod.Spec.InitContainers) > 0 {
		return errdefs.InvalidInput("unsupported runtime pod")
	}
	container := pod.Spec.Containers[0]
	if len(container.Env) > 0 || len(container.EnvFrom) > 0 || len(container.Command) > 0 || len(container.Args) > 0 {
		return errdefs.InvalidInput("runtime overrides unsupported")
	}
	if len(p.host.Runtimes) > 0 {
		var staging map[string]any
		if err = p.call(ctx, "configure", "", nil, &staging); err != nil {
			return err
		}
	}
	var result map[string]any
	if err = p.call(ctx, "create", string(pod.UID), pod, &result); err != nil {
		return err
	}
	p.mu.Lock()
	p.pods[pod.Namespace+"/"+pod.Name] = pod
	p.mu.Unlock()
	return nil
}
func (p *provider) UpdatePod(ctx context.Context, pod *v1.Pod) error { return p.CreatePod(ctx, pod) }
func (p *provider) GetPod(_ context.Context, namespace, name string) (*v1.Pod, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	pod := p.pods[namespace+"/"+name]
	if pod == nil {
		return nil, errdefs.NotFound("pod not found")
	}
	return pod.DeepCopy(), nil
}
func (p *provider) GetPods(ctx context.Context) ([]*v1.Pod, error) {
	var pods []*v1.Pod
	if err := p.call(ctx, "list", "", nil, &pods); err != nil {
		return nil, err
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	for _, pod := range pods {
		p.pods[pod.Namespace+"/"+pod.Name] = pod
	}
	return pods, nil
}
func (p *provider) GetPodStatus(ctx context.Context, namespace, name string) (*v1.PodStatus, error) {
	pod, err := p.GetPod(ctx, namespace, name)
	if err != nil {
		return nil, err
	}
	var result struct {
		Running  bool `json:"running"`
		Ready    bool `json:"ready"`
		Draining bool `json:"draining"`
		Epoch    struct {
			PID   int    `json:"pid"`
			Birth string `json:"birth"`
		} `json:"epoch"`
	}
	err = p.call(ctx, "status", string(pod.UID), nil, &result)
	if errdefs.IsNotFound(err) {
		// The host answered but has lost the runtime, for example after a
		// re-image. Failing the pod lets its ReplicaSet replace it, as kubelet
		// does for an evicted pod.
		return &v1.PodStatus{Phase: v1.PodFailed, Reason: "RuntimeLost", Message: "The GPU host has no record of this pod",
			Conditions: []v1.PodCondition{{Type: v1.PodReady, Status: v1.ConditionFalse}, {Type: v1.ContainersReady, Status: v1.ConditionFalse}}}, nil
	}
	if err != nil {
		return &v1.PodStatus{Phase: v1.PodRunning, Reason: "HostUnreachable",
			Conditions: []v1.PodCondition{{Type: v1.PodReady, Status: v1.ConditionFalse}, {Type: v1.ContainersReady, Status: v1.ConditionFalse}}}, nil
	}
	status := &v1.PodStatus{Phase: v1.PodFailed, Reason: "RuntimeExited"}
	if pod.Spec.RestartPolicy != v1.RestartPolicyNever {
		status.Phase = v1.PodPending
		status.Reason = "RestartingRuntime"
	}
	if result.Running {
		ready := v1.ConditionFalse
		runtimeReady := v1.ConditionFalse
		if result.Ready {
			runtimeReady = v1.ConditionTrue
		}
		incarnation := fmt.Sprintf("runpod://%d:%s", result.Epoch.PID, result.Epoch.Birth)
		current, err := p.source.Pods(namespace).Get(name)
		qualified := err == nil && current.UID == pod.UID && current.Annotations["gradiated.com/qualified"] == "true" &&
			current.Annotations["gradiated.com/qualified-runtime"] == incarnation
		if result.Ready && (qualified || pod.Annotations["gradiated.com/workload-kind"] == "training") {
			ready = v1.ConditionTrue
		}
		status.Phase = v1.PodRunning
		status.Reason = ""
		status.Conditions = []v1.PodCondition{{Type: "RuntimeReady", Status: runtimeReady}, {Type: v1.PodReady, Status: ready}, {Type: v1.ContainersReady, Status: runtimeReady}, {Type: v1.PodInitialized, Status: v1.ConditionTrue}, {Type: v1.PodScheduled, Status: v1.ConditionTrue}}
		status.ContainerStatuses = []v1.ContainerStatus{{Name: pod.Spec.Containers[0].Name, Image: pod.Spec.Containers[0].Image, Ready: result.Ready, ContainerID: fmt.Sprintf("runpod://%d:%s", result.Epoch.PID, result.Epoch.Birth), State: v1.ContainerState{Running: &v1.ContainerStateRunning{}}}}
	}
	return status, nil
}
func (p *provider) DeletePod(ctx context.Context, pod *v1.Pod) error {
	for {
		var result struct {
			Deleted bool `json:"deleted"`
		}
		if err := p.call(ctx, "delete", string(pod.UID), pod, &result); err != nil {
			return err
		}
		if result.Deleted {
			p.mu.Lock()
			delete(p.pods, pod.Namespace+"/"+pod.Name)
			p.mu.Unlock()
			// Host cleanup completed the drain; Virtual Kubelet otherwise waits another grace period.
			zero := int64(0)
			uid := pod.UID
			err := p.client.Pods(pod.Namespace).Delete(ctx, pod.Name, metav1.DeleteOptions{
				GracePeriodSeconds: &zero, Preconditions: &metav1.Preconditions{UID: &uid},
			})
			if apierrors.IsNotFound(err) {
				return nil
			}
			return err
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(5 * time.Second):
		}
	}
}
func (p *provider) NotifyPods(ctx context.Context, callback func(*v1.Pod)) {
	go func() {
		ticker := time.NewTicker(5 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				p.mu.Lock()
				pods := make([]*v1.Pod, 0, len(p.pods))
				for _, pod := range p.pods {
					pods = append(pods, pod.DeepCopy())
				}
				p.mu.Unlock()
				for _, pod := range pods {
					status, err := p.GetPodStatus(ctx, pod.Namespace, pod.Name)
					if err == nil {
						pod.Status = *status
						callback(pod)
					}
				}
			}
		}
	}()
}
func (p *provider) Ping(ctx context.Context) error {
	var result struct {
		InstanceID string `json:"instance_id"`
		SharedGPU  bool   `json:"shared_gpu"`
	}
	if err := p.call(ctx, "ping", "", nil, &result); err != nil {
		return err
	}
	if result.InstanceID != p.host.InstanceID {
		return fmt.Errorf("host identity mismatch")
	}
	p.sharesGPUs.Store(result.SharedGPU)
	return nil
}
func (p *provider) NotifyNodeStatus(ctx context.Context, callback func(*v1.Node)) {
	go func() {
		ticker := time.NewTicker(10 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if err := reconcileNodeTaints(ctx, p.client.Nodes(), p.host); err != nil {
					log.Printf("reconcile node reservations %s: %v", p.host.InstanceID, err)
				}
				copy := p.node.DeepCopy()
				ready := v1.ConditionTrue
				if p.Ping(ctx) != nil {
					ready = v1.ConditionFalse
				}
				// The agent may have changed since the node was created.
				p.offer(copy)
				copy.Status.Conditions = []v1.NodeCondition{{Type: v1.NodeReady, Status: ready, LastHeartbeatTime: metav1.Now(), LastTransitionTime: metav1.Now()}}
				callback(copy)
			}
		}
	}()
}

// startupParts reads which startup state the host has on disk, such as
// "bundle.<runtime>"; the host agent refreshes it every minute.
func (p *provider) startupParts(ctx context.Context) ([]string, error) {
	var result struct {
		Parts []string `json:"parts"`
	}
	err := p.callPayload(ctx, map[string]any{"operation": "startup_parts"}, &result)
	// The frozen recovery agent rejects the operation; it reports nothing, so stale labels go.
	if errdefs.IsInvalidInput(err) && strings.HasSuffix(err.Error(), fmt.Sprintf("returned %d", http.StatusUnprocessableEntity)) {
		return nil, nil
	}
	return result.Parts, err
}

// nodeLabels are the labels a host's node is created with. The provider label
// comes from the GpuHost, so a workload can select one provider's hosts.
func nodeLabels(h host) map[string]string {
	labels := map[string]string{"type": "virtual-kubelet", "kubernetes.io/hostname": "gpu-" + h.InstanceID, providerLabel: h.Provider, "gradiated.com/instance-id": h.InstanceID, "nvidia.com/gpu.product": h.GPUProduct, "nvidia.com/gpu.count": fmt.Sprint(h.GPUCount)}
	if h.FaultDomain != "" {
		labels[faultDomainLabel] = h.FaultDomain
	}
	return labels
}

// nodeResources is what a host's node offers the scheduler. Each GPU counts
// once per slot, so shared pods can each request one. An agent that cannot
// share GPUs would claim a shared pod's GPU for it alone, so until it can, a
// host with several slots offers none; its running pods stay.
func nodeResources(h host, sharesGPUs bool) v1.ResourceList {
	gpus := h.GPUCount
	if h.GPUSlots > 1 {
		gpus = 0
		if sharesGPUs {
			gpus = h.GPUCount * h.GPUSlots
		}
	}
	return v1.ResourceList{
		v1.ResourceCPU:    *resource.NewQuantity(h.CPU, resource.DecimalSI),
		v1.ResourceMemory: resource.MustParse(fmt.Sprintf("%dGi", h.MemoryGiB)),
		v1.ResourcePods:   resource.MustParse("16"),
		"nvidia.com/gpu":  *resource.NewQuantity(gpus, resource.DecimalSI),
	}
}

// offer sets what the host's node offers, given what its agent last said.
func (p *provider) offer(node *v1.Node) {
	node.Status.Capacity = nodeResources(p.host, p.sharesGPUs.Load())
	node.Status.Allocatable = node.Status.Capacity.DeepCopy()
}

// runHost drives h's virtual node until ctx ends or a controller fails. It
// returns only once its controllers and informers have ended, so the next
// runHost for the same host never overlaps it.
func runHost(ctx context.Context, client kubernetes.Interface, namespace string, h host, fence *hostFence) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	name := "gpu-" + h.InstanceID
	resources := nodeResources(h, false)
	labels := nodeLabels(h)
	if err := labelNode(ctx, client, h); err != nil {
		return err
	}
	if err := reconcileNodeTaints(ctx, client.CoreV1().Nodes(), h); err != nil {
		return err
	}
	spec := &v1.Node{ObjectMeta: metav1.ObjectMeta{Name: name, Labels: labels},
		Spec:   v1.NodeSpec{Taints: nodeTaints(h)},
		Status: v1.NodeStatus{Capacity: resources, Allocatable: resources.DeepCopy(), NodeInfo: v1.NodeSystemInfo{OperatingSystem: "linux", Architecture: "amd64", KubeletVersion: "v1.33.5"}, Conditions: []v1.NodeCondition{{Type: v1.NodeReady, Status: v1.ConditionTrue, LastHeartbeatTime: metav1.Now(), LastTransitionTime: metav1.Now()}}}}
	factory := informers.NewSharedInformerFactoryWithOptions(client, time.Minute, informers.WithNamespace(namespace), informers.WithTweakListOptions(func(o *metav1.ListOptions) {
		o.FieldSelector = fields.OneTermEqualSelector("spec.nodeName", name).String()
	}))
	resourcesFactory := informers.NewSharedInformerFactoryWithOptions(client, time.Minute, informers.WithNamespace(namespace))
	pods := factory.Core().V1().Pods()
	p := &provider{host: h, fence: fence, source: pods.Lister(), client: client.CoreV1(), pods: map[string]*v1.Pod{}, node: spec}
	if err := p.Ping(ctx); err != nil {
		return err
	}
	p.offer(spec)
	broadcaster := record.NewBroadcaster()
	defer broadcaster.Shutdown()
	broadcaster.StartRecordingToSink(&typedv1.EventSinkImpl{Interface: client.CoreV1().Events(namespace)})
	pc, err := node.NewPodController(node.PodControllerConfig{PodClient: statusClient{client.CoreV1()}, PodInformer: pods, Provider: p,
		SyncPodsFromKubernetesRateLimiter:     workqueue.NewItemExponentialFailureRateLimiter(5*time.Second, 30*time.Second),
		SyncPodsFromKubernetesShouldRetryFunc: retryHostOperation,
		EventRecorder:                         broadcaster.NewRecorder(scheme.Scheme, v1.EventSource{Component: "runpod-kubelet", Host: name}),
		SecretInformer:                        resourcesFactory.Core().V1().Secrets(), ConfigMapInformer: resourcesFactory.Core().V1().ConfigMaps(), ServiceInformer: resourcesFactory.Core().V1().Services()})
	if err != nil {
		return err
	}
	nc, err := node.NewNodeController(p, spec, client.CoreV1().Nodes(), node.WithNodeEnableLeaseV1(client.CoordinationV1().Leases("kube-node-lease"), 40))
	if err != nil {
		return err
	}
	var running sync.WaitGroup
	defer func() {
		cancel()
		running.Wait()
		factory.Shutdown()
		resourcesFactory.Shutdown()
	}()
	factory.Start(ctx.Done())
	resourcesFactory.Start(ctx.Done())
	running.Add(3)
	go func() {
		defer running.Done()
		reconcileStartupLabelsEvery(ctx, client, name, p.startupParts, time.Minute)
	}()
	go func() {
		defer running.Done()
		if err := pc.Run(ctx, 2); err != nil && ctx.Err() == nil {
			log.Printf("pod controller %s failed: %v", name, err)
		}
	}()
	go func() {
		defer running.Done()
		if err := nc.Run(ctx); err != nil && ctx.Err() == nil {
			log.Printf("node controller %s failed: %v", name, err)
		}
	}()
	select {
	case <-ctx.Done():
		return nil
	case <-pc.Done():
		return pc.Err()
	case <-nc.Done():
		return nc.Err()
	}
}

// driveHost claims h for this leader, then configures it and runs its virtual
// node until ctx ends.
// lost is called once another controller holds the lease.
func driveHost(ctx context.Context, client kubernetes.Interface, namespace, identity string, lease *coordination.Lease, term string, h host, objects dynamic.Interface, lost func()) {
	pause := func() {
		select {
		case <-ctx.Done():
		case <-time.After(5 * time.Second):
		}
	}
	var fence *hostFence
	for fence == nil {
		epoch, err := claimHost(ctx, client, namespace, identity, lease, term, h)
		if ctx.Err() != nil {
			return
		}
		if errors.Is(err, errLeadershipChanged) {
			lost()
			return
		}
		if err != nil {
			log.Printf("host %s claim failed: %v", h.InstanceID, err)
			pause()
			continue
		}
		fence = leaderFence(client, namespace, identity, lease, term, h, epoch, lost)
	}
	var configuring sync.WaitGroup
	defer configuring.Wait()
	configuring.Add(1)
	go func() {
		defer configuring.Done()
		configureHostEvery(ctx, objects, &provider{host: h, fence: fence}, 10*time.Second)
	}()
	for ctx.Err() == nil {
		if err := runHost(ctx, client, namespace, h, fence); err != nil {
			log.Printf("host %s controller failed: %v", h.InstanceID, err)
		}
		pause()
	}
}

func checkQualification(selector string) error {
	config, err := rest.InClusterConfig()
	if err != nil {
		return err
	}
	client, err := kubernetes.NewForConfig(config)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Minute)
	defer cancel()
	for {
		pods, err := client.CoreV1().Pods("gpu-inference").List(ctx, metav1.ListOptions{LabelSelector: selector})
		if err != nil {
			return err
		}
		complete := len(pods.Items) > 0
		for _, pod := range pods.Items {
			incarnation := ""
			if len(pod.Status.ContainerStatuses) > 0 {
				incarnation = pod.Status.ContainerStatuses[0].ContainerID
			}
			if incarnation != "" && pod.Annotations["gradiated.com/qualification-error"] == incarnation {
				return fmt.Errorf("SDK qualification rejected pod %s", pod.Name)
			}
			ready := false
			for _, condition := range pod.Status.Conditions {
				if condition.Type == v1.PodReady && condition.Status == v1.ConditionTrue {
					ready = true
				}
			}
			if !ready || pod.DeletionTimestamp != nil || pod.Annotations["gradiated.com/qualified"] != "true" {
				complete = false
			}
		}
		if complete {
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(5 * time.Second):
		}
	}
}

const (
	// One controller process drives every virtual GPU node (reflectors, node
	// heartbeats, pod status patches, and leader election) through a shared
	// client. Raising client-go's 5 QPS / 10 Burst default avoids starving
	// heartbeats during restarts and steady-state polling.
	kubernetesClientQPS   float32 = 50
	kubernetesClientBurst         = 100
)

func configureClientRateLimit(config *rest.Config) {
	if config.QPS == 0 {
		config.QPS = kubernetesClientQPS
	}
	if config.Burst == 0 {
		config.Burst = kubernetesClientBurst
	}
}

func main() {
	check := flag.String("check-qualification", "", "wait for SDK-qualified pods matching this selector")
	path := flag.String("config", "/etc/gpu-controller/hosts.json", "host configuration")
	flag.Parse()
	if *check != "" {
		if err := checkQualification(*check); err != nil {
			log.Fatal(err)
		}
		return
	}
	data, err := os.ReadFile(*path)
	if err != nil {
		log.Fatal(err)
	}
	var config configuration
	if err = json.Unmarshal(data, &config); err != nil {
		log.Fatal(err)
	}
	if config.Namespace != "gpu-inference" {
		log.Fatal("invalid GPU namespace")
	}
	var clientConfig *rest.Config
	if os.Getenv("KUBECONFIG") != "" {
		clientConfig, err = clientcmd.BuildConfigFromFlags("", os.Getenv("KUBECONFIG"))
	} else {
		clientConfig, err = rest.InClusterConfig()
	}
	if err != nil {
		log.Fatal(err)
	}
	configureClientRateLimit(clientConfig)
	client, err := kubernetes.NewForConfig(clientConfig)
	if err != nil {
		log.Fatal(err)
	}
	objects, err := dynamic.NewForConfig(clientConfig)
	if err != nil {
		log.Fatal(err)
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	go func() {
		http.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(200) })
		server := &http.Server{Addr: ":9090", ReadHeaderTimeout: 5 * time.Second}
		if err := server.ListenAndServe(); err != nil {
			log.Printf("health server: %v", err)
			cancel()
		}
	}()
	identity := os.Getenv("POD_NAME")
	if identity == "" {
		identity = fmt.Sprintf("local-%d", os.Getpid())
	}
	lock := &resourcelock.LeaseLock{LeaseMeta: metav1.ObjectMeta{Name: "gpu-controller", Namespace: config.Namespace}, Client: client.CoordinationV1(), LockConfig: resourcelock.ResourceLockConfig{Identity: identity}}
	leaderelection.RunOrDie(ctx, leaderelection.LeaderElectionConfig{Lock: lock, LeaseDuration: 30 * time.Second, RenewDeadline: 20 * time.Second, RetryPeriod: 5 * time.Second, ReleaseOnCancel: true,
		Callbacks: leaderelection.LeaderCallbacks{
			OnStartedLeading: func(leader context.Context) {
				lease, err := client.CoordinationV1().Leases(config.Namespace).Get(leader, "gpu-controller", metav1.GetOptions{})
				if err != nil {
					log.Print(err)
					cancel()
					return
				}
				term := string(uuid.NewUUID())
				// An unreadable fleet gives up the lease so another replica can
				// try; an empty one runs no hosts until GpuHosts appear.
				list := func(ctx context.Context) ([]host, error) {
					ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
					defer cancel()
					hosts, err := listHosts(ctx, objects)
					for index := range hosts {
						hosts[index].Runtimes = runtimesFor(config.Runtimes, hosts[index].GPUProduct)
					}
					return hosts, err
				}
				hosts, err := list(leader)
				if err != nil {
					log.Printf("GpuHost objects are unavailable, giving up leadership: %v", err)
					cancel()
					return
				}
				fleet := &hostFleet{run: func(ctx context.Context, h host) {
					driveHost(ctx, client, config.Namespace, identity, lease, term, h, objects, cancel)
				}}
				fleet.follow(leader, hosts, list, 10*time.Second)
			},
			OnStoppedLeading: func() { cancel() },
		},
	})
}
