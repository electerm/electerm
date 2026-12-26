# Electerm Remote

Use two Electerm desktop apps on a trusted LAN. The **host** shares its primary display. The **viewer** can see the entire display and use the host's mouse and keyboard, including in other apps. Only approve a person you trust with that access.

## Connect

1. On the host, click **Electerm Remote** in the left sidebar or the Electerm logo menu. Select the private IPv4 address reachable from the viewer and click **Start sharing**. The invitation lasts five minutes.
2. On the viewer, create an **Electerm Remote** bookmark. Enter the host address and port shown on the host, then choose **Save and connect**.
3. Check the viewer's address on the host. Read the eight-digit code from the viewer and enter it on the host within 90 seconds. Click **Allow control**. A wrong code ends the invitation.
4. Click inside the video to send keyboard input. Click **Stop sharing** on the host or disconnect the viewer tab to end the session.

One invitation accepts one viewer. To reconnect, start a fresh invitation and open the saved bookmark. Each connection requires a new code and local approval.

## Requirements

- Allow direct connectivity between the two machines. Electerm uses TCP port `7443` by default for TLS signaling and WebRTC for the display and input. The firewall must allow direct WebRTC traffic, including dynamic UDP ports. Guest Wi-Fi may isolate devices.
- On macOS, the host needs **Accessibility** and **Screen & System Audio Recording** (called **Screen Recording** on earlier versions) in **System Settings → Privacy & Security**. Restart Electerm if prompted.
- Electerm installs RobotJS for mouse and keyboard control. If its native module is missing or cannot load, you can still use Electerm and connect as a viewer, but you cannot host a session.
- On Linux, hosting requires an X11 session. On Windows, control is limited to applications the running user can control.

This version supports attended sessions on a private IPv4 network. It has no relay, unattended sign-in, audio, clipboard sync or file transfer. Changes to the display configuration can end the session.

On Linux, Electerm checks for screen lock every half second. Some X11 screen lockers do not report their state to Electron. Stop sharing before locking or leaving the computer.

Linux hosts ignore Num Lock and the numeric keypad's plus and multiply keys. Use the main keyboard for `+` and `*` with the host's keyboard layout.

## Running from source

If an older npm version tries to compile RobotJS and fails because the build machine lacks X11 headers, run `ROBOTJS=1 npm install` on Linux. This skips the RobotJS native build check for that install. Hosting still requires a working binary for the target machine.
