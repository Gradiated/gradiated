package main

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	v1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/dynamic"
	dynamicfake "k8s.io/client-go/dynamic/fake"
	"k8s.io/client-go/kubernetes/fake"
	k8stesting "k8s.io/client-go/testing"
)

func TestStartupLabelsFollowTheHostAndLeaveOtherLabels(t *testing.T) {
	ctx := context.Background()
	rt, stale := strings.Repeat("a", 16), strings.Repeat("b", 16)
	others := map[string]string{"gradiated.com/fault-domain": "m1", "gradiated.com/kernels." + rt: "true", "example.com/bundle." + stale: "true"}
	initial := map[string]string{"gradiated.com/bundle." + stale: "true", "gradiated.com/weights." + rt: "true"}
	for key, value := range others {
		initial[key] = value
	}
	client := fake.NewSimpleClientset(&v1.Node{ObjectMeta: metav1.ObjectMeta{Name: "gpu-x", Labels: initial}})
	labels := func() map[string]string {
		node, err := client.CoreV1().Nodes().Get(ctx, "gpu-x", metav1.GetOptions{})
		if err != nil {
			t.Fatal(err)
		}
		return node.Labels
	}
	reported := func(parts ...string) func(context.Context) ([]string, error) {
		return func(context.Context) ([]string, error) { return parts, nil }
	}

	if err := reconcileStartupLabels(ctx, client, "gpu-x", reported("bundle."+rt, "weights."+rt, "other."+rt, "bundle.XYZ")); err != nil {
		t.Fatal(err)
	}
	want := map[string]string{"gradiated.com/bundle." + rt: "true", "gradiated.com/weights." + rt: "true"}
	for key, value := range others {
		want[key] = value
	}
	if got := labels(); !reflect.DeepEqual(got, want) {
		t.Fatalf("labels = %v, want %v", got, want)
	}

	unreachable := func(context.Context) ([]string, error) { return nil, errors.New("host unreachable") }
	if err := reconcileStartupLabels(ctx, client, "gpu-x", unreachable); err == nil {
		t.Fatal("a failed read was not reported")
	}
	if got := labels(); !reflect.DeepEqual(got, want) {
		t.Fatalf("a failed read changed the labels to %v", got)
	}

	if err := reconcileStartupLabels(ctx, client, "gpu-x", reported()); err != nil {
		t.Fatal(err)
	}
	if got := labels(); !reflect.DeepEqual(got, others) {
		t.Fatalf("labels = %v, want %v", got, others)
	}
	if err := reconcileStartupLabels(ctx, client, "gpu-missing", reported()); err != nil {
		t.Fatalf("a missing node is not an error: %v", err)
	}
}

func gpuHostObject(id string, gpus int64) *unstructured.Unstructured {
	return &unstructured.Unstructured{Object: map[string]any{
		"apiVersion": "fleet.gradiated.com/v1alpha1",
		"kind":       "GpuHost",
		"metadata":   map[string]any{"name": "gpu-" + id},
		"spec": map[string]any{
			"instanceId": id,
			"provider":   map[string]any{"name": "runpod", "accountId": "user_test", "podId": "pod" + id[:4], "machineId": "machine" + id[:4]},
			"inventory":  map[string]any{"gpuProduct": "B300", "gpuCount": gpus, "cpu": int64(64), "memoryGiB": int64(896)},
			"managementSecret": map[string]any{
				"key": "gradiated/prod/platform/gpu-host/" + id,
			},
		},
	}}
}

func fleetClient(objects ...runtime.Object) *dynamicfake.FakeDynamicClient {
	return dynamicfake.NewSimpleDynamicClientWithCustomListKinds(runtime.NewScheme(),
		map[schema.GroupVersionResource]string{gpuHosts: "GpuHostList"}, objects...)
}

const (
	first  = "01a0f19d-1ff3-7613-8cbf-81b693c0f0d4"
	second = "01a0fbf7-5276-700b-903b-7e04da150ed6"
)

func TestControllerReadsTheFleetFromGpuHosts(t *testing.T) {
	hosts, err := listHosts(context.Background(), fleetClient(gpuHostObject(second, 8), gpuHostObject(first, 4)))
	if err != nil || len(hosts) != 2 || hosts[0].InstanceID != first || hosts[1].InstanceID != second {
		t.Fatalf("hosts = %+v, err %v", hosts, err)
	}
	want := host{InstanceID: first, Provider: "runpod", Endpoint: "http://gpu-" + first + ".tailscale-inference.svc.cluster.local:8888/_kubelet",
		TokenFile: "/var/run/gradiated-host-keys/" + first, GPUCount: 4, CPU: 64, MemoryGiB: 896, GPUProduct: "B300",
		FaultDomain: "machine01a0"}
	if !reflect.DeepEqual(hosts[0], want) {
		t.Fatalf("host = %+v, want %+v", hosts[0], want)
	}
}

func awsHostObject(id string) *unstructured.Unstructured {
	object := gpuHostObject(id, 1)
	spec := object.Object["spec"].(map[string]any)
	spec["provider"] = map[string]any{"name": "aws", "accountId": "111122223333", "region": "us-east-1",
		"availabilityZone": "us-east-1b", "ec2InstanceId": "i-0123456789abcdef0"}
	spec["inventory"] = map[string]any{"gpuProduct": "L4", "gpuCount": int64(1), "cpu": int64(3), "memoryGiB": int64(12)}
	return object
}

func TestAnAwsHostIsLabelledWithItsProviderAndZone(t *testing.T) {
	hosts, err := listHosts(context.Background(), fleetClient(awsHostObject(second), gpuHostObject(first, 4)))
	if err != nil || len(hosts) != 2 {
		t.Fatalf("hosts = %+v, err %v", hosts, err)
	}
	if hosts[0].Provider != "runpod" || hosts[0].FaultDomain != "machine01a0" {
		t.Fatalf("runpod host = %+v", hosts[0])
	}
	aws := hosts[1]
	if aws.Provider != "aws" || aws.FaultDomain != "us-east-1b" || aws.GPUProduct != "L4" {
		t.Fatalf("aws host = %+v", aws)
	}
	labels := nodeLabels(aws)
	want := map[string]string{"type": "virtual-kubelet", "kubernetes.io/hostname": "gpu-" + second,
		"gradiated.com/provider": "aws", "gradiated.com/instance-id": second, "nvidia.com/gpu.product": "L4",
		"nvidia.com/gpu.count": "1", "gradiated.com/fault-domain": "us-east-1b"}
	if !reflect.DeepEqual(labels, want) {
		t.Fatalf("labels = %v, want %v", labels, want)
	}
	if got := nodeLabels(hosts[0])["gradiated.com/provider"]; got != "runpod" {
		t.Fatalf("runpod provider label = %q", got)
	}
}

func slottedHostObject(id string, gpus int64, slots any) *unstructured.Unstructured {
	object := gpuHostObject(id, gpus)
	object.Object["spec"].(map[string]any)["inventory"].(map[string]any)["gpuSlots"] = slots
	object.Object["spec"].(map[string]any)["extraTaints"] = []any{map[string]any{"key": reservedTaint, "value": "qwen-small", "effect": "NoSchedule"}}
	return object
}

func TestGPUSlotsMultiplyTheAdvertisedGPUsButNotThePhysicalCount(t *testing.T) {
	for name, c := range map[string]struct {
		object *unstructured.Unstructured
		gpus   string
	}{
		"no slots":   {gpuHostObject(first, 4), "4"},
		"one slot":   {slottedHostObject(first, 4, int64(1)), "4"},
		"four slots": {slottedHostObject(first, 1, int64(4)), "4"},
	} {
		h, err := hostFromObject(c.object.Object)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		resources := nodeResources(h, true)
		gpu := resources["nvidia.com/gpu"]
		if gpu.String() != c.gpus {
			t.Errorf("%s: node offers %s GPUs, want %s", name, gpu.String(), c.gpus)
		}
		if resources.Cpu().String() != "64" || resources.Memory().String() != "896Gi" || resources.Pods().String() != "16" {
			t.Errorf("%s: resources = %v", name, resources)
		}
		if got, want := nodeLabels(h)["nvidia.com/gpu.count"], fmt.Sprint(h.GPUCount); got != want {
			t.Errorf("%s: gpu.count label = %s, want %s", name, got, want)
		}
	}
}

func TestANebiusHostIsLabelledWithItsProviderAndRegion(t *testing.T) {
	object := slottedHostObject(first, 1, int64(4))
	object.Object["spec"].(map[string]any)["provider"] = map[string]any{"name": "nebius", "accountId": "project-test",
		"region": "eu-north1", "nebiusInstanceId": "computeinstance-test"}
	hosts, err := listHosts(context.Background(), fleetClient(object))
	if err != nil || len(hosts) != 1 {
		t.Fatalf("hosts = %+v, err %v", hosts, err)
	}
	labels := nodeLabels(hosts[0])
	if labels[providerLabel] != "nebius" || labels[faultDomainLabel] != "eu-north1" {
		t.Fatalf("labels = %v", labels)
	}
}

func TestAnInvalidGpuHostIsSkippedNotTheWholeFleet(t *testing.T) {
	misnamed := gpuHostObject(first, 4)
	misnamed.SetName("gpu-other")
	unknown := gpuHostObject(first, 4)
	unknown.Object["spec"].(map[string]any)["provider"].(map[string]any)["name"] = "elsewhere"
	unreserved := slottedHostObject(first, 1, int64(4))
	delete(unreserved.Object["spec"].(map[string]any), "extraTaints")
	for name, object := range map[string]*unstructured.Unstructured{
		"misnamed":          misnamed,
		"too many GPU":      gpuHostObject(first, 9),
		"no GPUs":           gpuHostObject(first, 0),
		"unknown provider":  unknown,
		"too many slots":    slottedHostObject(first, 1, int64(9)),
		"negative slots":    slottedHostObject(first, 4, int64(-1)),
		"unreserved slots":  unreserved,
		"slots on two GPUs": slottedHostObject(first, 2, int64(4)),
	} {
		hosts, err := listHosts(context.Background(), fleetClient(object, gpuHostObject(second, 8)))
		if err != nil || len(hosts) != 1 || hosts[0].InstanceID != second {
			t.Fatalf("%s: hosts = %+v, err %v", name, hosts, err)
		}
	}
}

func TestAFleetThatCannotBeListedIsAnErrorNotAnEmptyFleet(t *testing.T) {
	client := fleetClient(gpuHostObject(first, 4))
	client.PrependReactor("list", "gpuhosts", func(k8stesting.Action) (bool, runtime.Object, error) {
		return true, nil, errors.New("the API server is unavailable")
	})
	hosts, err := listHosts(context.Background(), client)
	if err == nil || hosts != nil {
		t.Fatalf("hosts = %+v, err %v; a list error must not read as an empty fleet", hosts, err)
	}
}

// fleetRun records which hosts' workers run and how often each has started.
type fleetRun struct {
	mu      sync.Mutex
	started map[string]int
	running map[string]int
	// hold keeps a stopped worker from ending.
	hold chan struct{}
}

func (r *fleetRun) run(ctx context.Context, h host) {
	r.mu.Lock()
	if r.started == nil {
		r.started, r.running = map[string]int{}, map[string]int{}
	}
	r.started[h.InstanceID]++
	r.running[h.InstanceID]++
	r.mu.Unlock()
	<-ctx.Done()
	if r.hold != nil {
		<-r.hold
	}
	r.mu.Lock()
	r.running[h.InstanceID]--
	r.mu.Unlock()
}

func (r *fleetRun) counts(id string) (started, running int) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.started[id], r.running[id]
}

func (r *fleetRun) expect(t *testing.T, id string, started, running int) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for {
		s, n := r.counts(id)
		if s == started && n == running {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("host %s started %d times with %d running, want %d and %d", id, s, n, started, running)
		}
		time.Sleep(time.Millisecond)
	}
}

// followFleet follows client's GpuHosts until the test ends.
func followFleet(t *testing.T, client dynamic.Interface, record *fleetRun) (list func(error)) {
	t.Helper()
	ctx, stop := context.WithCancel(context.Background())
	var failure atomic.Pointer[error]
	hosts, err := listHosts(ctx, client)
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		(&hostFleet{run: record.run}).follow(ctx, hosts, func(ctx context.Context) ([]host, error) {
			if err := failure.Load(); err != nil && *err != nil {
				return nil, *err
			}
			return listHosts(ctx, client)
		}, 5*time.Millisecond)
	}()
	t.Cleanup(func() {
		stop()
		select {
		case <-done:
		case <-time.After(2 * time.Second):
			t.Error("the fleet did not stop with its context")
		}
	})
	return func(err error) { failure.Store(&err) }
}

func TestAddingChangingOrRemovingOneHostLeavesTheOthersRunning(t *testing.T) {
	client, record, ctx := fleetClient(gpuHostObject(first, 4)), &fleetRun{}, context.Background()
	followFleet(t, client, record)
	record.expect(t, first, 1, 1)

	if _, err := client.Resource(gpuHosts).Create(ctx, gpuHostObject(second, 8), metav1.CreateOptions{}); err != nil {
		t.Fatal(err)
	}
	record.expect(t, second, 1, 1)

	if _, err := client.Resource(gpuHosts).Update(ctx, gpuHostObject(second, 2), metav1.UpdateOptions{}); err != nil {
		t.Fatal(err)
	}
	record.expect(t, second, 2, 1)

	if err := client.Resource(gpuHosts).Delete(ctx, "gpu-"+second, metav1.DeleteOptions{}); err != nil {
		t.Fatal(err)
	}
	record.expect(t, second, 2, 0)

	if _, err := client.Resource(gpuHosts).Create(ctx, gpuHostObject(second, 2), metav1.CreateOptions{}); err != nil {
		t.Fatal(err)
	}
	record.expect(t, second, 3, 1)
	record.expect(t, first, 1, 1)
}

func TestAFleetThatCannotBeListedKeepsItsHostsRunning(t *testing.T) {
	client, record := fleetClient(gpuHostObject(first, 4)), &fleetRun{}
	fail := followFleet(t, client, record)
	record.expect(t, first, 1, 1)
	fail(errors.New("the API server is unavailable"))
	time.Sleep(50 * time.Millisecond)
	record.expect(t, first, 1, 1)
}

func TestAChangedHostWaitsForItsPreviousWorker(t *testing.T) {
	client, record := fleetClient(gpuHostObject(first, 4)), &fleetRun{hold: make(chan struct{})}
	followFleet(t, client, record)
	record.expect(t, first, 1, 1)
	if _, err := client.Resource(gpuHosts).Update(context.Background(), gpuHostObject(first, 2), metav1.UpdateOptions{}); err != nil {
		t.Fatal(err)
	}
	time.Sleep(50 * time.Millisecond)
	started, running := record.counts(first)
	close(record.hold)
	if started != 1 || running != 1 {
		t.Fatalf("host started %d times with %d running before its previous worker ended", started, running)
	}
	record.expect(t, first, 2, 1)
}

func TestEquivalentGpuHostsAreTheSameHost(t *testing.T) {
	if !sameHost(host{InstanceID: first}, host{InstanceID: first, ExtraTaints: hostTaints{}}) {
		t.Fatal("an empty extraTaints must not restart a host")
	}
	if sameHost(host{InstanceID: first, GPUCount: 1}, host{InstanceID: first, GPUCount: 2}) {
		t.Fatal("a different inventory must restart a host")
	}
}

func TestAnEmptyFleetStartsHostsWhenTheyAppear(t *testing.T) {
	client, record := fleetClient(), &fleetRun{}
	followFleet(t, client, record)
	if _, err := client.Resource(gpuHosts).Create(context.Background(), gpuHostObject(first, 4), metav1.CreateOptions{}); err != nil {
		t.Fatal(err)
	}
	record.expect(t, first, 1, 1)
}

func TestInventoryAndFaultDomainLabelsFollowTheGpuHostOnAnExistingNode(t *testing.T) {
	name := "gpu-" + first
	client := fake.NewSimpleClientset(&v1.Node{ObjectMeta: metav1.ObjectMeta{Name: name, Labels: map[string]string{
		"type": "virtual-kubelet", "nvidia.com/gpu.product": "RTX-PRO-6000", "nvidia.com/gpu.count": "1"}}})
	ctx := context.Background()
	h := host{InstanceID: first, GPUProduct: "B300", GPUCount: 4, FaultDomain: "uyx8qy1ypzwg"}
	if err := labelNode(ctx, client, h); err != nil {
		t.Fatal(err)
	}
	node, _ := client.CoreV1().Nodes().Get(ctx, name, metav1.GetOptions{})
	want := map[string]string{"type": "virtual-kubelet", "nvidia.com/gpu.product": "B300", "nvidia.com/gpu.count": "4", faultDomainLabel: "uyx8qy1ypzwg"}
	for key, value := range want {
		if node.Labels[key] != value {
			t.Fatalf("labels = %v, want %v", node.Labels, want)
		}
	}
	h.FaultDomain = ""
	if err := labelNode(ctx, client, h); err != nil {
		t.Fatal(err)
	}
	node, _ = client.CoreV1().Nodes().Get(ctx, name, metav1.GetOptions{})
	if _, present := node.Labels[faultDomainLabel]; present {
		t.Fatalf("labels = %v", node.Labels)
	}
	if err := labelNode(ctx, client, host{InstanceID: second, GPUProduct: "B300", GPUCount: 8}); err != nil {
		t.Fatalf("a node not created yet must not fail: %v", err)
	}
}
