#pragma once

#include "desmond/http_client.h"

#include <cstddef>
#include <mutex>
#include <ostream>
#include <string>

namespace desmond {

enum class RuntimeState { unready, ready, draining };

class RuntimeHealth {
public:
  static constexpr std::size_t default_failure_threshold = 3;

  RuntimeHealth(HttpRequestSpec request, std::ostream &log,
                std::size_t failure_threshold = default_failure_threshold);

  void check();
  void start_draining();
  [[nodiscard]] RuntimeState state() const;

private:
  HttpRequestSpec request_;
  HttpFailureLog failure_log_;
  std::size_t failure_threshold_;
  mutable std::mutex mutex_;
  RuntimeState state_{RuntimeState::unready};
  std::size_t consecutive_failures_{0};
};

} // namespace desmond
