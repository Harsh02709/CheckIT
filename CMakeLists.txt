cmake_minimum_required(VERSION 3.22)
project(CheckIT VERSION 0.1.0 LANGUAGES C CXX)
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
if(NOT CMAKE_SYSTEM_NAME STREQUAL "Linux")
  message(FATAL_ERROR "The local process supervisor requires Linux")
endif()

# Fetch once, verify before use, allow a warm offline rebuild.
set(deps "${CMAKE_BINARY_DIR}/deps")
file(MAKE_DIRECTORY "${deps}")
function(fetch file url digest)
  set(dest "${deps}/${file}")
  if(EXISTS "${dest}")
    file(SHA256 "${dest}" hash)
    if(hash STREQUAL digest)
      return()
    endif()
  endif()
  # A transient error must not replace a previously verified dependency.
  foreach(source IN ITEMS "${url}" ${ARGN} "${url}")
    file(DOWNLOAD "${source}" "${dest}.part" TLS_VERIFY ON TIMEOUT 90 STATUS result)
    list(GET result 0 code)
    if(code EQUAL 0)
      file(SHA256 "${dest}.part" hash)
      if(NOT hash STREQUAL digest)
        message(FATAL_ERROR "Checksum mismatch for ${file} from ${source}")
      endif()
      file(RENAME "${dest}.part" "${dest}")
      return()
    endif()
    message(STATUS "Download failed for ${source} (${result})")
    execute_process(COMMAND "${CMAKE_COMMAND}" -E sleep 2)
  endforeach()
  message(FATAL_ERROR "Unable to download verified dependency ${file}")
endfunction()
fetch(httplib.h https://raw.githubusercontent.com/yhirose/cpp-httplib/v0.73.0/httplib.h
      e319edbd4013038d77ed4ed682f82f9c143a656da5cd06cd7546495da76a6363
      https://cdn.jsdelivr.net/gh/yhirose/cpp-httplib@v0.73.0/httplib.h)
fetch(json.hpp https://raw.githubusercontent.com/nlohmann/json/v3.12.0/single_include/nlohmann/json.hpp
      aaf127c04cb31c406e5b04a63f1ae89369fccde6d8fa7cdda1ed4f32dfc5de63
      https://cdn.jsdelivr.net/gh/nlohmann/json@v3.12.0/single_include/nlohmann/json.hpp)
fetch(sqlite.zip https://www.sqlite.org/2026/sqlite-amalgamation-3550000.zip
      c3408626159420e3096ff78825648787eb92e3e1250ecbae1ea096cfeb1fd782)
set(sql "${deps}/sqlite-amalgamation-3550000")
if(NOT EXISTS "${sql}/sqlite3.c")
  file(ARCHIVE_EXTRACT INPUT "${deps}/sqlite.zip" DESTINATION "${deps}")
endif()
add_library(sqlite STATIC "${sql}/sqlite3.c")
target_compile_definitions(sqlite PRIVATE SQLITE_OMIT_LOAD_EXTENSION SQLITE_DQS=0)
target_include_directories(sqlite PUBLIC "${sql}")
find_package(Threads REQUIRED)
add_library(core
  backend/src/controller.cpp
  backend/src/evidence.cpp
  backend/src/json_input.cpp
  backend/src/process.cpp
  backend/src/report.cpp
  backend/src/store.cpp
)
target_include_directories(core PUBLIC backend/include)
target_include_directories(core SYSTEM PUBLIC "${deps}")
target_compile_options(core PRIVATE -Wall -Wextra -Wpedantic)
target_link_libraries(core PUBLIC sqlite Threads::Threads)
add_executable(checkit backend/src/main.cpp backend/src/api.cpp)
target_link_libraries(checkit PRIVATE core)
target_compile_options(checkit PRIVATE -Wall -Wextra -Wpedantic)
enable_testing()
add_executable(core_tests backend/tests/unit.cpp)
target_link_libraries(core_tests PRIVATE core)
add_test(NAME core COMMAND core_tests)
add_test(NAME integration COMMAND python3 "${PROJECT_SOURCE_DIR}/backend/tests/integration.py" $<TARGET_FILE:checkit>)
set_tests_properties(integration PROPERTIES WORKING_DIRECTORY "${PROJECT_SOURCE_DIR}" TIMEOUT 150)
