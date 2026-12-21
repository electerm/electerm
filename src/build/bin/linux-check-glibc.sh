glibc_at_least() {
  [ "${current%.*}" -gt "${1%.*}" ] ||
    { [ "${current%.*}" -eq "${1%.*}" ] && [ "${current#*.}" -ge "${1#*.}" ]; }
}

# The dynamic loader can fail before Electron runs any application code.
check_glibc() {
  libc=$(LC_ALL=C getconf GNU_LIBC_VERSION 2>/dev/null) || return 0
  case "$libc" in
    "glibc "*) current=${libc#glibc } ;;
    *) return 0 ;;
  esac
  case "$current" in
    *[!0-9.]*|.*|*.|*.*.*) return 0 ;;
    *.*) ;;
    *) return 0 ;;
  esac
  if glibc_at_least @MIN_GLIBC@; then
    glibc_at_least @NATIVE_GLIBC@ && return 0
    # Local terminals and serial ports are optional. Keep SSH available.
    fatal=no
    zh="当前系统的 glibc 版本为 $current，部分组件需要 @NATIVE_GLIBC@。本地终端或串口可能无法使用。"
    en="Some components require glibc @NATIVE_GLIBC@. With glibc $current, local terminals or serial ports may not work."
  else
    fatal=yes
    zh="当前系统的 glibc 版本为 $current，启动此版本的 Electerm 需要 glibc @MIN_GLIBC@ 或更高版本。"
    en="This Electerm build requires glibc @MIN_GLIBC@ or later. Your system has glibc $current."
  fi

  case "@ARCH@" in
    loong*) zh_hint="仅当系统使用龙芯旧世界 ABI 时，请下载以下兼容版："
            en_hint="Download this legacy build only for the LoongArch old-world ABI:" ;;
    *) zh_hint="请下载适用于旧系统的兼容版："
       en_hint="Please download the legacy build:" ;;
  esac
  case "${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}" in
    zh*) message="$zh
$zh_hint" ;;
    *) message="$en
$en_hint" ;;
  esac
  message="$message
@LEGACY_ASSET@
https://github.com/electerm/electerm/releases/tag/v@VERSION@"
  printf '%s\n' "$message" >&2
  if [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
    zenity --error --title=Electerm --text="$message" 2>/dev/null ||
      kdialog --title Electerm --error "$message" 2>/dev/null ||
      notify-send -u critical Electerm "$message" 2>/dev/null ||
      xmessage -center "$message" 2>/dev/null || true
  fi
  if [ "$fatal" = yes ]; then exit 1; fi
}
check_glibc
