package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log"
	"regexp"
	"sort"
	"strings"
	"time"

	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/kubernetes"
)

var gpuHosts = schema.GroupVersionResource{Group: "fleet.gradiated.com", Version: "v1alpha1", Resource: "gpuhosts"}

const (
	faultDomainLabel = "gradiated.com/fault-domain"
	providerLabel    = "gradiated.com/provider"
	reservedTaint    = "gradiated.com/reserved"
)

// Node label values the GpuHost CRD admits for spec.provider.name.
var providers = map[string]bool{"runpod": true, "aws": true, "nebius": true}

type gpuHost struct {
	Metadata struct {
		Name string `json:"name"`
	} `json:"metadata"`
	Spec struct {
		InstanceID  string     `json:"instanceId"`
		ExtraTaints hostTaints `json:"extraTaints,omitempty"`
		Provider    struct {
			Name             string `json:"name"`
			MachineID        string `json:"machineId"`
			AvailabilityZone string `json:"availabilityZone"`
			Region           string `json:"region"`
		} `json:"provider"`
		Inventory struct {
			GPUProduct string `json:"gpuProduct"`
			GPUCount   int64  `json:"gpuCount"`
			GPUSlots   int64  `json:"gpuSlots"`
			CPU        int64  `json:"cpu"`
			MemoryGiB  int64  `json:"memoryGiB"`
		} `json:"inventory"`
	} `json:"spec"`
}

// The GpuHost CRD enforces the same bounds at admission;
// tools/gpu/render_config_test.py checks that they agree.
func validateHost(h host) error {
	if h.GPUCount < 1 || h.GPUCount > 8 || h.CPU < 1 || h.CPU > 512 || h.MemoryGiB < 1 || h.MemoryGiB > 4096 {
		return fmt.Errorf("host %s has invalid resource capacity", h.InstanceID)
	}
	if h.GPUSlots < 0 || h.GPUSlots > 8 {
		return fmt.Errorf("host %s has invalid GPU slots", h.InstanceID)
	}
	// Kubernetes counts slots, not GPUs, so an exclusive pod, or several GPUs,
	// would put more shared pods on a GPU than its slots.
	if h.GPUSlots > 1 && (h.GPUCount != 1 || !h.reserved()) {
		return fmt.Errorf("host %s offers several GPU slots, so it needs exactly one GPU and a %s reservation", h.InstanceID, reservedTaint)
	}
	if !providers[h.Provider] {
		return fmt.Errorf("host %s has unknown provider %q", h.InstanceID, h.Provider)
	}
	return validateExtraTaints(h.ExtraTaints)
}

// reserved reports whether only pods that name the host's reservation run on it.
func (h host) reserved() bool {
	for _, taint := range h.ExtraTaints {
		if taint.Key == reservedTaint {
			return true
		}
	}
	return false
}

func hostFromObject(object map[string]any) (host, error) {
	data, err := json.Marshal(object)
	if err != nil {
		return host{}, err
	}
	var item gpuHost
	if err := json.Unmarshal(data, &item); err != nil {
		return host{}, err
	}
	id := item.Spec.InstanceID
	if item.Metadata.Name != "gpu-"+id {
		return host{}, fmt.Errorf("GpuHost %s is not named after instance %s", item.Metadata.Name, id)
	}
	// A RunPod host's fault domain is its machine; an EC2 instance's is its
	// availability zone. Nebius shows neither, so its is the region.
	domain := item.Spec.Provider.MachineID
	switch item.Spec.Provider.Name {
	case "aws":
		domain = item.Spec.Provider.AvailabilityZone
	case "nebius":
		domain = item.Spec.Provider.Region
	}
	h := host{
		InstanceID:  id,
		Provider:    item.Spec.Provider.Name,
		Endpoint:    "http://gpu-" + id + ".tailscale-inference.svc.cluster.local:8888/_kubelet",
		TokenFile:   "/var/run/gradiated-host-keys/" + id,
		GPUCount:    item.Spec.Inventory.GPUCount,
		GPUSlots:    item.Spec.Inventory.GPUSlots,
		CPU:         item.Spec.Inventory.CPU,
		MemoryGiB:   item.Spec.Inventory.MemoryGiB,
		GPUProduct:  item.Spec.Inventory.GPUProduct,
		FaultDomain: domain,
		ExtraTaints: item.Spec.ExtraTaints,
	}
	return h, validateHost(h)
}

// listHosts reads the fleet from GpuHost objects, sorted by instance ID. An
// invalid object is skipped and logged; the gpu-fleet operator marks it Degraded.
func listHosts(ctx context.Context, client dynamic.Interface) ([]host, error) {
	list, err := client.Resource(gpuHosts).List(ctx, metav1.ListOptions{})
	if err != nil {
		return nil, err
	}
	hosts := make([]host, 0, len(list.Items))
	for _, item := range list.Items {
		h, err := hostFromObject(item.Object)
		if err != nil {
			log.Printf("skipping GpuHost %s: %v", item.GetName(), err)
			continue
		}
		hosts = append(hosts, h)
	}
	sort.Slice(hosts, func(i, j int) bool { return hosts[i].InstanceID < hosts[j].InstanceID })
	return hosts, nil
}

// hostFleet runs one worker per GpuHost and follows the GpuHost objects, so
// adding, editing or removing one host leaves every other host's virtual node
// alone. One goroutine uses it.
type hostFleet struct {
	// run drives a host until its context ends.
	run     func(ctx context.Context, h host)
	workers map[string]*hostWorker
}

type hostWorker struct {
	host     host
	stop     context.CancelFunc
	stopping bool
	done     chan struct{}
}

// sameHost compares what a GpuHost sets on a host, so equivalent spellings,
// such as an absent and an empty extraTaints, are not a change.
func sameHost(a, b host) bool {
	first, _ := json.Marshal(a)
	second, _ := json.Marshal(b)
	return bytes.Equal(first, second)
}

// sync makes the running workers match hosts. A changed or returning host
// starts only once its previous worker has ended, so two never drive one node;
// until then a later sync starts it.
func (f *hostFleet) sync(ctx context.Context, hosts []host) {
	if f.workers == nil {
		f.workers = map[string]*hostWorker{}
	}
	wanted := make(map[string]host, len(hosts))
	for _, h := range hosts {
		wanted[h.InstanceID] = h
	}
	for id, worker := range f.workers {
		select {
		case <-worker.done:
			delete(f.workers, id)
			continue
		default:
		}
		h, present := wanted[id]
		if !worker.stopping && (!present || !sameHost(h, worker.host)) {
			if !present {
				log.Printf("host %s left the GpuHost fleet", id)
			} else {
				log.Printf("host %s changed; restarting its virtual node", id)
			}
			worker.stopping = true
			worker.stop()
		}
	}
	if ctx.Err() != nil {
		return
	}
	for id, h := range wanted {
		if f.workers[id] != nil {
			continue
		}
		hostContext, stop := context.WithCancel(ctx)
		worker := &hostWorker{host: h, stop: stop, done: make(chan struct{})}
		f.workers[id] = worker
		go func() {
			defer close(worker.done)
			defer stop()
			f.run(hostContext, worker.host)
		}()
	}
}

// follow keeps the workers in step with the GpuHost objects until ctx ends,
// then waits for them. A fleet that cannot be listed changes nothing.
func (f *hostFleet) follow(ctx context.Context, initial []host, list func(context.Context) ([]host, error), every time.Duration) {
	f.sync(ctx, initial)
	for ctx.Err() == nil {
		select {
		case <-ctx.Done():
		case <-time.After(every):
			hosts, err := list(ctx)
			if err != nil {
				log.Printf("GpuHost watch: %v", err)
				continue
			}
			f.sync(ctx, hosts)
		}
	}
	for _, worker := range f.workers {
		<-worker.done
	}
}

// labelNode sets the labels a GpuHost edit can change. virtual-kubelet applies
// labels only when it first creates a node; a missing node is created later
// with them.
func labelNode(ctx context.Context, client kubernetes.Interface, h host) error {
	var domain any
	if h.FaultDomain != "" {
		domain = h.FaultDomain
	}
	labels := map[string]any{
		"nvidia.com/gpu.product": h.GPUProduct,
		"nvidia.com/gpu.count":   fmt.Sprint(h.GPUCount),
		faultDomainLabel:         domain,
	}
	patch, err := json.Marshal(map[string]any{"metadata": map[string]any{"labels": labels}})
	if err != nil {
		return err
	}
	_, err = client.CoreV1().Nodes().Patch(ctx, "gpu-"+h.InstanceID, types.MergePatchType, patch, metav1.PatchOptions{})
	if apierrors.IsNotFound(err) {
		return nil
	}
	return err
}

// startupPartKinds are the startup state the host agent reports per runtime.
// A kind added here becomes a gradiated.com/<kind>.<runtime> label.
var startupPartKinds = []string{"bundle", "weights"}

var startupLabel = regexp.MustCompile(`^gradiated\.com/(` + strings.Join(startupPartKinds, "|") + `)\.[0-9a-f]{16}$`)

// reconcileStartupLabels makes the node's gradiated.com/<kind>.<runtime>
// labels match the parts the host reports: it adds missing ones, removes ones
// no longer reported and leaves every other label alone. When the host cannot
// be read the labels stay as they are.
func reconcileStartupLabels(ctx context.Context, client kubernetes.Interface, name string, fetch func(context.Context) ([]string, error)) error {
	parts, err := fetch(ctx)
	if err != nil {
		return fmt.Errorf("read startup parts: %w", err)
	}
	node, err := client.CoreV1().Nodes().Get(ctx, name, metav1.GetOptions{})
	if apierrors.IsNotFound(err) {
		return nil
	}
	if err != nil {
		return err
	}
	wanted := map[string]bool{}
	for _, part := range parts {
		if key := "gradiated.com/" + part; startupLabel.MatchString(key) {
			wanted[key] = true
		}
	}
	labels := map[string]any{}
	for key := range node.Labels {
		if startupLabel.MatchString(key) && !wanted[key] {
			labels[key] = nil
		}
	}
	for key := range wanted {
		if node.Labels[key] != "true" {
			labels[key] = "true"
		}
	}
	if len(labels) == 0 {
		return nil
	}
	patch, err := json.Marshal(map[string]any{"metadata": map[string]any{"labels": labels}})
	if err != nil {
		return err
	}
	_, err = client.CoreV1().Nodes().Patch(ctx, name, types.MergePatchType, patch, metav1.PatchOptions{})
	if apierrors.IsNotFound(err) {
		return nil
	}
	return err
}

// reconcileStartupLabelsEvery corrects the startup labels now and then every
// interval, so a missed pass or a manual edit is fixed by the next one.
func reconcileStartupLabelsEvery(ctx context.Context, client kubernetes.Interface, name string, fetch func(context.Context) ([]string, error), every time.Duration) {
	for {
		if err := reconcileStartupLabels(ctx, client, name, fetch); err != nil && ctx.Err() == nil {
			log.Printf("startup labels of %s left unchanged: %v", name, err)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(every):
		}
	}
}
