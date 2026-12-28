#include "flutter_window.h"

#include <cctype>
#include <optional>
#include <sstream>
#include <string>

#include "flutter/generated_plugin_registrant.h"

namespace {

std::wstring Utf8ToWide(const std::string& utf8) {
  if (utf8.empty()) return std::wstring();
  int len = ::MultiByteToWideChar(CP_UTF8, 0, utf8.c_str(),
                                  static_cast<int>(utf8.size()), nullptr, 0);
  if (len <= 0) return std::wstring();
  std::wstring out(static_cast<size_t>(len), L'\0');
  ::MultiByteToWideChar(CP_UTF8, 0, utf8.c_str(), static_cast<int>(utf8.size()),
                        &out[0], len);
  return out;
}

bool GetBoolArg(const flutter::EncodableMap& map, const char* key, bool fallback) {
  auto it = map.find(flutter::EncodableValue(key));
  if (it == map.end()) return fallback;
  if (const auto* v = std::get_if<bool>(&it->second)) return *v;
  return fallback;
}

std::wstring GetStringArg(const flutter::EncodableMap& map, const char* key) {
  auto it = map.find(flutter::EncodableValue(key));
  if (it == map.end()) return std::wstring();
  if (const auto* v = std::get_if<std::string>(&it->second)) {
    return Utf8ToWide(*v);
  }
  return std::wstring();
}

std::string ToUpperAscii(std::string s) {
  for (char& ch : s) {
    ch = static_cast<char>(std::toupper(static_cast<unsigned char>(ch)));
  }
  return s;
}

std::string TrimAscii(const std::string& s) {
  size_t start = 0;
  while (start < s.size() && std::isspace(static_cast<unsigned char>(s[start]))) start++;
  size_t end = s.size();
  while (end > start && std::isspace(static_cast<unsigned char>(s[end - 1]))) end--;
  return s.substr(start, end - start);
}

bool ParseBossKeyCombo(const std::string& raw, UINT& mods, UINT& vk) {
  mods = MOD_NOREPEAT;
  vk = 0;
  bool has_mod = false;
  bool is_fn = false;

  std::stringstream ss(raw);
  std::string part;
  while (std::getline(ss, part, '+')) {
    std::string token = ToUpperAscii(TrimAscii(part));
    if (token.empty()) continue;
    if (token == "CTRL" || token == "CONTROL") {
      mods |= MOD_CONTROL;
      has_mod = true;
    } else if (token == "ALT") {
      mods |= MOD_ALT;
      has_mod = true;
    } else if (token == "SHIFT") {
      mods |= MOD_SHIFT;
      has_mod = true;
    } else if (token.size() == 1 && token[0] >= 'A' && token[0] <= 'Z') {
      vk = static_cast<UINT>(token[0]);
    } else if (token.size() == 1 && token[0] >= '0' && token[0] <= '9') {
      vk = static_cast<UINT>(token[0]);
    } else if (token.size() >= 2 && token[0] == 'F') {
      int n = std::atoi(token.c_str() + 1);
      if (n >= 1 && n <= 12) {
        vk = VK_F1 + (n - 1);
        is_fn = true;
      }
    } else if (token == "`") {
      vk = VK_OEM_3;
    } else if (token == "-") {
      vk = VK_OEM_MINUS;
    } else if (token == "=") {
      vk = VK_OEM_PLUS;
    } else if (token == "[") {
      vk = VK_OEM_4;
    } else if (token == "]") {
      vk = VK_OEM_6;
    } else if (token == ";") {
      vk = VK_OEM_1;
    } else if (token == "'") {
      vk = VK_OEM_7;
    } else if (token == ",") {
      vk = VK_OEM_COMMA;
    } else if (token == ".") {
      vk = VK_OEM_PERIOD;
    } else if (token == "/") {
      vk = VK_OEM_2;
    }
  }
  return vk != 0 && (has_mod || is_fn);
}

}  // namespace

FlutterWindow::FlutterWindow(const flutter::DartProject& project)
    : project_(project) {}

FlutterWindow::~FlutterWindow() {}

bool FlutterWindow::OnCreate() {
  if (!Win32Window::OnCreate()) {
    return false;
  }

  RECT frame = GetClientArea();

  // The size here must match the window dimensions to avoid unnecessary surface
  // creation / destruction in the startup path.
  flutter_controller_ = std::make_unique<flutter::FlutterViewController>(
      frame.right - frame.left, frame.bottom - frame.top, project_);
  // Ensure that basic setup of the controller was successful.
  if (!flutter_controller_->engine() || !flutter_controller_->view()) {
    return false;
  }
  RegisterPlugins(flutter_controller_->engine());
  SetChildContent(flutter_controller_->view()->GetNativeWindow());

  // Wire lightweight native tray card popup channel.
  tray_popup_ = std::make_unique<TrayPopup>();
  tray_channel_ =
      std::make_unique<flutter::MethodChannel<flutter::EncodableValue>>(
          flutter_controller_->engine()->messenger(),
          "hongguo/tray_popup",
          &flutter::StandardMethodCodec::GetInstance());
  tray_popup_->SetActionCallback([this](const std::string& action) {
    if (tray_channel_) {
      tray_channel_->InvokeMethod(
          "onAction",
          std::make_unique<flutter::EncodableValue>(action));
    }
  });
  tray_channel_->SetMethodCallHandler(
      [this](const flutter::MethodCall<flutter::EncodableValue>& call,
             std::unique_ptr<flutter::MethodResult<flutter::EncodableValue>> result) {
        if (call.method_name() == "show") {
          TrayPopupState st;
          if (const auto* args =
                  std::get_if<flutter::EncodableMap>(call.arguments())) {
            st.dark = GetBoolArg(*args, "dark", true);
            st.hidden = GetBoolArg(*args, "hidden", false);
            st.pinned = GetBoolArg(*args, "pinned", false);
            st.title = GetStringArg(*args, "title");
            st.subtitle = GetStringArg(*args, "subtitle");
          }
          if (tray_popup_) tray_popup_->ShowAtCursor(st);
          result->Success(flutter::EncodableValue(true));
        } else if (call.method_name() == "hide") {
          if (tray_popup_) tray_popup_->Hide();
          result->Success(flutter::EncodableValue(true));
        } else {
          result->NotImplemented();
        }
      });

  // Wire system-wide global hotkey channel for Boss Key.
  boss_key_channel_ =
      std::make_unique<flutter::MethodChannel<flutter::EncodableValue>>(
          flutter_controller_->engine()->messenger(),
          "hongguo/boss_key",
          &flutter::StandardMethodCodec::GetInstance());
  boss_key_channel_->SetMethodCallHandler(
      [this](const flutter::MethodCall<flutter::EncodableValue>& call,
             std::unique_ptr<flutter::MethodResult<flutter::EncodableValue>> result) {
        if (call.method_name() == "register") {
          std::string combo;
          if (const auto* s = std::get_if<std::string>(call.arguments())) {
            combo = *s;
          }
          if (boss_key_registered_) {
            ::UnregisterHotKey(GetHandle(), kBossKeyId);
            boss_key_registered_ = false;
          }
          UINT mods = 0;
          UINT vk = 0;
          bool ok = false;
          if (ParseBossKeyCombo(combo, mods, vk)) {
            ok = ::RegisterHotKey(GetHandle(), kBossKeyId, mods, vk) != 0;
            boss_key_registered_ = ok;
          }
          result->Success(flutter::EncodableValue(ok));
        } else if (call.method_name() == "unregister") {
          if (boss_key_registered_) {
            ::UnregisterHotKey(GetHandle(), kBossKeyId);
            boss_key_registered_ = false;
          }
          result->Success(flutter::EncodableValue(true));
        } else {
          result->NotImplemented();
        }
      });

  // Wire native stealth mode channel (auto-hide on cursor leave, reveal on return).
  stealth_channel_ =
      std::make_unique<flutter::MethodChannel<flutter::EncodableValue>>(
          flutter_controller_->engine()->messenger(),
          "hongguo/stealth",
          &flutter::StandardMethodCodec::GetInstance());
  stealth_channel_->SetMethodCallHandler(
      [this](const flutter::MethodCall<flutter::EncodableValue>& call,
             std::unique_ptr<flutter::MethodResult<flutter::EncodableValue>> result) {
        if (call.method_name() == "setEnabled") {
          bool enable = false;
          if (const auto* b = std::get_if<bool>(call.arguments())) {
            enable = *b;
          }
          stealth_on_ = enable;
          stealth_out_since_ = 0;
          if (enable) {
            ::SetTimer(GetHandle(), kStealthTimerId, 100, nullptr);
          } else {
            ::KillTimer(GetHandle(), kStealthTimerId);
            if (stealth_hidden_) {
              stealth_hidden_ = false;
              if (!stealth_hold_) {
                ::ShowWindow(GetHandle(), SW_SHOWNOACTIVATE);
              }
              if (stealth_channel_) {
                stealth_channel_->InvokeMethod(
                    "onHiddenChanged",
                    std::make_unique<flutter::EncodableValue>(false));
              }
            }
          }
          result->Success(flutter::EncodableValue(true));
        } else if (call.method_name() == "setHold") {
          bool hold = false;
          if (const auto* b = std::get_if<bool>(call.arguments())) {
            hold = *b;
          }
          stealth_hold_ = hold;
          stealth_out_since_ = 0;
          if (hold && stealth_hidden_) {
            stealth_hidden_ = false;
            if (stealth_channel_) {
              stealth_channel_->InvokeMethod(
                  "onHiddenChanged",
                  std::make_unique<flutter::EncodableValue>(false));
            }
          }
          result->Success(flutter::EncodableValue(true));
        } else {
          result->NotImplemented();
        }
      });

  flutter_controller_->engine()->SetNextFrameCallback([&]() {
    this->Show();
  });

  // Flutter can complete the first frame before the "show window" callback is
  // registered. The following call ensures a frame is pending to ensure the
  // window is shown. It is a no-op if the first frame hasn't completed yet.
  flutter_controller_->ForceRedraw();

  return true;
}

void FlutterWindow::OnDestroy() {
  if (stealth_on_) {
    ::KillTimer(GetHandle(), kStealthTimerId);
    stealth_on_ = false;
  }
  stealth_channel_.reset();
  if (boss_key_registered_) {
    ::UnregisterHotKey(GetHandle(), kBossKeyId);
    boss_key_registered_ = false;
  }
  boss_key_channel_.reset();
  tray_popup_.reset();
  tray_channel_.reset();
  if (flutter_controller_) {
    flutter_controller_ = nullptr;
  }

  Win32Window::OnDestroy();
}

LRESULT
FlutterWindow::MessageHandler(HWND hwnd, UINT const message,
                              WPARAM const wparam,
                              LPARAM const lparam) noexcept {
  // Give Flutter, including plugins, an opportunity to handle window messages.
  if (flutter_controller_) {
    std::optional<LRESULT> result =
        flutter_controller_->HandleTopLevelWindowProc(hwnd, message, wparam,
                                                      lparam);
    if (result) {
      return *result;
    }
  }

  switch (message) {
    case WM_TIMER:
      if (wparam == kStealthTimerId && stealth_on_ && !stealth_hold_) {
        HWND target = GetHandle();
        POINT pt{};
        if (!::GetCursorPos(&pt)) break;
        if (!stealth_hidden_) {
          if (::IsIconic(target) || !::IsWindowVisible(target)) {
            stealth_out_since_ = 0;
            break;
          }
          RECT r{};
          if (!::GetWindowRect(target, &r)) break;
          bool inside = pt.x >= r.left - kStealthMarginPx &&
                        pt.x < r.right + kStealthMarginPx &&
                        pt.y >= r.top - kStealthMarginPx &&
                        pt.y < r.bottom + kStealthMarginPx;
          if (inside) {
            stealth_out_since_ = 0;
            break;
          }
          ULONGLONG now = ::GetTickCount64();
          if (stealth_out_since_ == 0) {
            stealth_out_since_ = now;
            break;
          }
          if (now - stealth_out_since_ < kStealthDelayMs) break;
          stealth_rect_ = r;
          stealth_hidden_ = true;
          stealth_out_since_ = 0;
          ::ShowWindow(target, SW_HIDE);
          if (stealth_channel_) {
            stealth_channel_->InvokeMethod(
                "onHiddenChanged",
                std::make_unique<flutter::EncodableValue>(true));
          }
        } else {
          bool inside = pt.x >= stealth_rect_.left - kStealthMarginPx &&
                        pt.x < stealth_rect_.right + kStealthMarginPx &&
                        pt.y >= stealth_rect_.top - kStealthMarginPx &&
                        pt.y < stealth_rect_.bottom + kStealthMarginPx;
          if (inside) {
            stealth_hidden_ = false;
            stealth_out_since_ = 0;
            ::ShowWindow(target, SW_SHOWNOACTIVATE);
            if (stealth_channel_) {
              stealth_channel_->InvokeMethod(
                  "onHiddenChanged",
                  std::make_unique<flutter::EncodableValue>(false));
            }
          }
        }
        return 0;
      }
      break;
    case WM_HOTKEY:
      if (static_cast<int>(wparam) == kBossKeyId && boss_key_channel_) {
        boss_key_channel_->InvokeMethod("onPressed", nullptr);
        return 0;
      }
      break;
    case WM_FONTCHANGE:
      flutter_controller_->engine()->ReloadSystemFonts();
      break;
  }

  return Win32Window::MessageHandler(hwnd, message, wparam, lparam);
}
