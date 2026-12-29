#pragma once
#include "checkit.hpp"
#ifdef _WIN32
#include <windows.h>
#endif

namespace checkit {
// Node arguments and SQLite's narrow API expect UTF-8 on every platform.
inline std::string utf8(const fs::path &path) {
  const auto value = path.u8string();
  return {reinterpret_cast<const char *>(value.data()), value.size()};
}

inline void reject_link(const fs::path &path) {
#ifdef _WIN32
  // Directory junctions and other reparse points can redirect the job tree.
  const auto flags = GetFileAttributesW(path.c_str());
  if (flags == INVALID_FILE_ATTRIBUTES) {
    const auto error = GetLastError();
    if (error == ERROR_FILE_NOT_FOUND || error == ERROR_PATH_NOT_FOUND)
      return;
    throw std::runtime_error("Cannot inspect local state path");
  }
  if (flags & FILE_ATTRIBUTE_REPARSE_POINT)
#else
  if (fs::is_symlink(path))
#endif
    throw std::runtime_error("Refusing linked state path");
}
} // namespace checkit
