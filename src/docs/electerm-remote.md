# Electerm Remote

Use two Electerm desktop apps on a trusted LAN. The **host** shares its primary display. The **viewer** can see the entire display and use the host's mouse and keyboard, including in other apps. Only approve a person you trust with that access.

## Connect

1. On the host, open **Settings → Electerm Remote** or click the desktop icon in the left sidebar. Select the private IPv4 address reachable from the viewer and click **Start sharing**.
2. On the viewer, create an **Electerm Remote** bookmark. Enter the host address and port shown on the host, then choose **Save and connect**.
3. Check the viewer's address on the host. Enter the eight-digit code shown on the viewer and click **Allow control**. Each connection requires a new code and local approval.
4. Click inside the video to send keyboard input. Click **Stop sharing** on the host or disconnect the viewer tab to end the session.

## Host status and startup

**Ready** means the host is idle. **Waiting for connection** means it is listening for one viewer. You can close Settings. Neither listening nor waiting for approval has a time limit. If you decline a request, enter a wrong code or the viewer disconnects, the host returns to listening. Use **Stop listening** or **Stop sharing** to stop the host.

Turn on **Start listening when Electerm opens** to listen automatically after login. This setting is off by default and uses the address and port saved on this computer. If the address is unavailable, select another one in Settings. Stopping the host leaves your startup preference unchanged.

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
