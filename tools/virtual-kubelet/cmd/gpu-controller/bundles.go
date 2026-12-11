package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"regexp"
	"slices"
	"time"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/dynamic"
)

type hostBundle struct {
	SHA256 string `json:"sha256"`
	BaseID string `json:"base_id"`
}

var (
	bundleDigest = regexp.MustCompile(`^[0-9a-f]{64}$`)
	bundleBase   = regexp.MustCompile(`^[A-Za-z0-9._-]{1,64}$`)
)

// targetBundle reads the bundle the gpu-fleet operator chose for a host from
// its GpuHost status; nil means the host keeps the bundle it runs.
func targetBundle(ctx context.Context, objects dynamic.Interface, instanceID string) (*hostBundle, error) {
	object, err := objects.Resource(gpuHosts).Get(ctx, "gpu-"+instanceID, metav1.GetOptions{})
	if err != nil {
		return nil, err
	}
	data, err := json.Marshal(object.Object)
	if err != nil {
		return nil, err
	}
	var item struct {
		Status struct {
			Rollout struct {
				Bundle *struct {
					SHA256 string `json:"sha256"`
					BaseID string `json:"baseId"`
				} `json:"bundle"`
			} `json:"rollout"`
		} `json:"status"`
	}
	if err := json.Unmarshal(data, &item); err != nil {
		return nil, err
	}
	bundle := item.Status.Rollout.Bundle
	if bundle == nil {
		return nil, nil
	}
	if !bundleDigest.MatchString(bundle.SHA256) || !bundleBase.MatchString(bundle.BaseID) {
		return nil, fmt.Errorf("GpuHost gpu-%s names an invalid host bundle", instanceID)
	}
	return &hostBundle{SHA256: bundle.SHA256, BaseID: bundle.BaseID}, nil
}

// runtimesFor returns the runtimes a host with this GPU should hold. A runtime
// that lists gpu_products is staged only on those GPUs, so one model's bundles
// don't take disk and download time on hosts that never run it. A runtime
// without the list, or with one that can't be read, is staged on every host.
// With no runtime left the host is not configured and keeps what it holds,
// because its agent refuses an empty catalogue.
func runtimesFor(catalogue json.RawMessage, gpuProduct string) json.RawMessage {
	var runtimes map[string]json.RawMessage
	if err := json.Unmarshal(catalogue, &runtimes); err != nil {
		return catalogue
	}
	for digest, profile := range runtimes {
		var only struct {
			GPUProducts []string `json:"gpu_products"`
		}
		if json.Unmarshal(profile, &only) != nil {
			continue
		}
		if len(only.GPUProducts) > 0 && !slices.Contains(only.GPUProducts, gpuProduct) {
			delete(runtimes, digest)
		}
	}
	if len(runtimes) == 0 {
		return nil
	}
	filtered, err := json.Marshal(runtimes)
	if err != nil {
		return catalogue
	}
	return filtered
}

// configureHost stages the pod runtimes and, if the operator chose one, the
// host bundle. Only the controller holds the fencing epoch configure needs.
func configureHost(ctx context.Context, objects dynamic.Interface, p *provider) error {
	payload := map[string]any{"operation": "configure", "runtimes": p.host.Runtimes}
	bundle, err := targetBundle(ctx, objects, p.host.InstanceID)
	if err != nil {
		log.Printf("host %s bundle target unavailable: %v", p.host.InstanceID, err)
	} else if bundle != nil {
		payload["host_bundle"] = bundle
	}
	var response map[string]any
	return p.fenced(ctx, payload, &response)
}

// configureHostEvery configures p's host now and then every interval until ctx ends.
func configureHostEvery(ctx context.Context, objects dynamic.Interface, p *provider, every time.Duration) {
	if len(p.host.Runtimes) == 0 {
		return
	}
	for {
		request, cancel := context.WithTimeout(ctx, 30*time.Second)
		if err := configureHost(request, objects, p); err != nil && ctx.Err() == nil {
			log.Printf("host %s configure: %v", p.host.InstanceID, err)
		}
		cancel()
		select {
		case <-ctx.Done():
			return
		case <-time.After(every):
		}
	}
}
