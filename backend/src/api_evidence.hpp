#pragma once
#include "checkit.hpp"
#include <charconv>
#include <string_view>

namespace checkit::api_evidence {

// Resolve only JSON members. An array's length and methods are not response
// fields.
inline const Json *field(const Json &body, std::string_view path) {
  auto value = &body;
  for (;;) {
    const auto dot = path.find('.');
    const auto key = path.substr(0, dot);
    if (value->is_object()) {
      auto child = value->find(std::string(key));
      if (child == value->end())
        return nullptr;
      value = &*child;
    } else if (value->is_array()) {
      if (key.empty() || (key.size() > 1 && key.front() == '0'))
        return nullptr;
      size_t index;
      auto end = key.data() + key.size();
      auto parsed = std::from_chars(key.data(), end, index);
      if (parsed.ec != std::errc{} || parsed.ptr != end ||
          index >= value->size())
        return nullptr;
      value = &value->at(index);
    } else {
      return nullptr;
    }
    if (dot == std::string_view::npos)
      return value;
    path.remove_prefix(dot + 1);
  }
}

inline bool functional(const Json &response, const Json &test) {
  if (response.at("status") != test.at("status") ||
      response.at("jsonContentType") != true)
    return false;
  const auto &body = response.at("body");
  if (test.contains("body") && test.at("body") != body)
    return false;
  if (test.contains("fields"))
    for (const auto &[key, expected] : test.at("fields").items()) {
      auto actual = field(body, key);
      if (!actual || *actual != expected)
        return false;
    }
  return true;
}

inline const char *type(const Json &value) {
  return value.is_number_integer() ? "integer" : value.type_name();
}

inline bool matches(const Json &value, const Json &expected) {
  return expected == type(value) || (expected == "number" && value.is_number());
}

// Only the bounded inline GET response subset accepted by the plan validator.
inline bool conforms(const Json &value, const Json &schema) {
  if (!matches(value, schema.at("type")))
    return false;
  if (value.is_object()) {
    if (schema.contains("required"))
      for (const auto &key : schema.at("required"))
        if (!value.contains(key.get_ref<const std::string &>()))
          return false;
    for (const auto &[key, child] : value.items()) {
      if (schema.contains("properties") &&
          schema.at("properties").contains(key)) {
        if (!conforms(child, schema.at("properties").at(key)))
          return false;
      } else if (!schema.value("additionalProperties", true))
        return false;
    }
  } else if (value.is_array() && schema.contains("items")) {
    for (const auto &child : value)
      if (!conforms(child, schema.at("items")))
        return false;
  }
  return true;
}

inline const Json *schemaFor(const Json &plan, const Json &test) {
  if (!plan.contains("openapi"))
    return nullptr;
  const auto &paths = plan.at("openapi").at("paths");
  auto path = paths.find(test.at("path").get_ref<const std::string &>());
  if (path == paths.end())
    return nullptr;
  const auto &responses = path->at("get").at("responses");
  auto response = responses.find(std::to_string(test.at("status").get<int>()));
  if (response == responses.end())
    return nullptr;
  return &response->at("content").at("application/json").at("schema");
}

inline bool contract(const Json &obs, const Json &response, const Json &plan,
                     size_t index) {
  const auto &test = plan.at("tests").at(index);
  const auto &body = response.at("body");
  auto types = Json::object();
  for (auto group : {"required", "optional"}) {
    if (!test.contains(group))
      continue;
    for (const auto &[key, expected] : test.at(group).items()) {
      auto actual = field(body, key);
      if (!actual && std::string_view(group) == "optional")
        continue;
      if (!actual || !matches(*actual, expected))
        return false;
      types[key] = type(*actual);
    }
  }
  auto schema = schemaFor(plan, test);
  return obs.at("types") == types && obs.at("openapi") == (schema != nullptr) &&
         (!schema || (response.at("status") == test.at("status") &&
                      conforms(body, *schema)));
}
} // namespace checkit::api_evidence
