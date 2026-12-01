#include "desmond/runtime_health.h"

#include <algorithm>
#include <utility>

namespace desmond {

RuntimeHealth::RuntimeHealth(HttpRequestSpec request, std::ostream &log,
                             const std::size_t failure_threshold)
    : request_(std::move(request)), failure_log_("runtime health check", log),
      failure_threshold_(std::max<std::size_t>(1, failure_threshold)) {}

void RuntimeHealth::check() {
  const auto result = http_request(request_);
  failure_log_.record(result);

  std::lock_guard lock(mutex_);
  if (state_ == RuntimeState::draining) {
    return;
  }

  if (succeeded(result)) {
    consecutive_failures_ = 0;
    state_ = RuntimeState::ready;
    return;
  }

  ++consecutive_failures_;
  if (state_ == RuntimeState::ready && consecutive_failures_ >= failure_threshold_) {
    state_ = RuntimeState::unready;
  }
}

void RuntimeHealth::start_draining() {
  std::lock_guard lock(mutex_);
  state_ = RuntimeState::draining;
}

RuntimeState RuntimeHealth::state() const {
  std::lock_guard lock(mutex_);
  return state_;
}

} // namespace desmond
