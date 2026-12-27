# Electerm Remote

Use two Electerm desktop apps on a trusted LAN. Both computers need a version that supports password authentication. **Anyone with the password can see the host’s primary display and control its keyboard and mouse without a confirmation prompt.** Share it only with someone you trust.

## Choose a password on the host

Open **Settings → Electerm Remote** or click the desktop icon in the left sidebar. Stop listening before changing the password.

- **Temporary password** is the default. Settings shows it in plain text while the host is idle or listening. Share it privately. It refreshes automatically every 30 minutes, and you can reconnect with it until it changes. Click the refresh button beside it to replace it immediately. The password is hidden during screen sharing. Expiration blocks new connections with the old password and leaves an active session connected.
- **Static password only** is selected when you set a static password. Enter a unique password of 12 to 256 characters and click **Set static password**. The host keeps a local verification record and generates no temporary password in this mode.
- **Static and temporary passwords** lets a regular viewer keep using a saved static password while another viewer can use the current temporary password. Either password works in the same viewer password field. Only one viewer can connect at a time. Refreshing the temporary password leaves the static password unchanged.

Switching between the two static password options preserves the saved password. Click **Remove static password** to return to temporary passwords only.

## Connect

1. On the host, select a private IPv4 address reachable from the viewer and click **Start sharing**. You can close Settings while waiting.
2. On the viewer, create an **Electerm Remote** bookmark with the host address and port. Optionally save the static password in the bookmark for automatic connection. For a temporary password, leave the bookmark password blank.
3. Choose **Save and connect**. If prompted, enter the password on the viewer. Click inside the video to send keyboard input.
4. Click **Stop sharing** on the host to stop the session and listener. Disconnecting from the viewer leaves the host ready for a new connection.

## Manage sessions

Open **Settings → Electerm Remote → Active sessions** to see each connected computer and when it connected. **Incoming** means someone is controlling this computer. **Outgoing** means you are viewing another computer. Click **Go to tab** to return to an outgoing session.

**Disconnect** ends only the selected session. Disconnecting an incoming viewer leaves the host listening, so the viewer can reconnect with a valid password. Use **Stop sharing** to disconnect the viewer and stop listening.

## Host status and startup

**Ready** means the host is idle. **Waiting for connection** means it is listening for one viewer without a time limit. An incorrect password leaves the listener running. Use **Stop listening** to close it.

Turn on **Start listening when Electerm opens** to listen automatically after login. This setting is off by default and uses the address and port saved on this computer. If the address is unavailable, select another one in Settings. Stopping the host leaves your startup preference unchanged.

## Requirements

- Allow direct connectivity between the two machines. Electerm uses TCP port `7443` by default for TLS signaling and WebRTC for the display and input. The firewall must allow direct WebRTC traffic, including dynamic UDP ports. Guest Wi-Fi may isolate devices.
- On macOS, the host needs **Accessibility** and **Screen & System Audio Recording** (called **Screen Recording** on earlier versions) in **System Settings → Privacy & Security**. Restart Electerm if prompted.
- Electerm installs RobotJS for mouse and keyboard control. If its native module is missing or cannot load, you can still use Electerm and connect as a viewer, but you cannot host a session.
- On Linux, hosting requires an X11 session. On Windows, control is limited to applications the running user can control.

Sessions require a private IPv4 network and an unlocked desktop. There is no relay, audio, clipboard sync or file transfer. Changes to the display configuration can end the session.

On Linux, Electerm checks for screen lock every half second. Some X11 screen lockers do not report their state to Electron. Stop sharing before locking or leaving the computer.

Linux hosts ignore Num Lock and the numeric keypad's plus and multiply keys. Use the main keyboard for `+` and `*` with the host's keyboard layout.

## Running from source

If an older npm version tries to compile RobotJS and fails because the build machine lacks X11 headers, run `ROBOTJS=1 npm install` on Linux. This skips the RobotJS native build check for that install. Hosting still requires a working binary for the target machine.
