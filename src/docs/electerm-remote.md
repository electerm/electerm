# Electerm Remote

Use two Electerm desktop apps on a trusted LAN. Both computers need a version that supports password authentication. **Anyone with the password can see the host’s primary display and control its keyboard and mouse without a confirmation prompt.** Share it only with someone you trust.

## Choose a password on the host

Open **Settings → Electerm Remote**, click the desktop icon in the left sidebar, or select **Electerm Remote Host** below the **Host** field in an Electerm Remote bookmark. Stop listening before changing the password.

- **Temporary password** is the default. Settings shows it in plain text while the host is idle or listening. Share it privately. It refreshes automatically every 30 minutes, and you can reconnect with it until it changes. Click the refresh button beside it to replace it immediately. The password is hidden during screen sharing. Expiration blocks new connections with the old password and leaves an active session connected.
- **Static password** is selected when you set a static password. Enter a unique password of 12 to 256 characters and click **Save password**. The host keeps only a local verification record, so it cannot generate a Quick Connect link for that password. Share the address and port with the viewer and provide the password separately.
- **Static password + Temporary password** lets a regular viewer keep using a saved static password while another viewer can use the current temporary password. Either password works in the same viewer password field. Only one viewer can connect at a time. Refreshing the temporary password leaves the static password unchanged.

Switching between the two static password options preserves the saved password. Click **Delete** beside the static password to return to temporary passwords only.

## Connect

On the host, select a private IPv4 address reachable from the viewer and click **Start sharing**. When the status reads **Waiting for connection**, choose how to connect.

- **Temporary password link** — When temporary passwords are enabled, click the copy icon beside **Quick Connect** or select the whole link and use **Copy**. **The clipboard contains the full address and temporary password.** Share the link privately. Paste it into **Quick Connect** on the viewer and press Enter. The link expires when the temporary password changes.
- **Address only** — Enter `electerm-remote://192.168.1.10:7443` in Quick Connect with the host's address and port. Enter the password when prompted.
- **Bookmark** — Create an **Electerm Remote** bookmark on the viewer with the host address and port. Optionally save the static password for automatic connection. For a temporary password, leave the bookmark password blank. Choose **Save and connect**.

Click inside the video to send keyboard input. Click **Stop sharing** on the host to stop the session and listener. Disconnecting from the viewer leaves the host ready for a new connection.

With **Hide IP** enabled, Electerm masks addresses in session details and Quick Connect previews. Open the LAN address list to see the available addresses.

## Video quality and keyboard shortcuts

Choose **Video quality** in the viewer's bookmark. During a session, use the selector next to **Disconnect** to change quality until you reconnect. This also works with Quick Connect. Older hosts keep their own settings and have no live selector.

| Preset | Maximum video size | Frame rate limit | Bitrate limit | When to use it |
| --- | --- | --- | --- | --- |
| 720p | 1280 × 720 | 15 fps | 2 Mbps | A slower connection |
| 1080p (default) | 1920 × 1080 | 30 fps | 8 Mbps | Everyday use |
| 4K | 3840 × 2160 | 30 fps | 30 Mbps | Reading small text on a fast LAN |

The 4K preset favors detail over frame rate. Actual video size and bitrate depend on the host display, encoder and connection. If typing or scrolling feels delayed, try a lower preset.

Click the video before using a shortcut. By default, Ctrl+C sends Ctrl+C. Enable **Ctrl ⇄ Cmd** in the bookmark to swap both left and right keys. For example, Cmd+C on a Mac viewer sends Ctrl+C to Windows or Linux, and Ctrl+C on a Windows or Linux viewer sends Cmd+C to a Mac. The Windows or Super key corresponds to Cmd. Copy and paste use the host's clipboard.

## Manage sessions

The sidebar badge counts active connections. Click the icon or open **Settings → Electerm Remote → Sessions** to see each connected computer and when it connected. **Incoming** means someone is controlling this computer. **Outgoing** means you are viewing another computer.

**Disconnect** ends only the selected session. Disconnecting an incoming viewer leaves the host listening, so the viewer can reconnect with a valid password. Use **Stop sharing** to disconnect the viewer and stop listening.

## Host status and startup

**Ready** means the host is idle. **Waiting for connection** means it is listening for one viewer without a time limit. An incorrect password leaves the listener running. Use **Stop listening** to close it.

Turn on **Start listening when Electerm opens** to listen automatically after login. This setting is off by default and uses the address and port saved on this computer. If the address is unavailable, select another one in Settings. Stopping the host leaves your startup preference unchanged.

## Requirements

- Allow direct connectivity between the two machines. Electerm uses TCP port `7443` by default for TLS signaling and WebRTC for the display and input. The firewall must allow direct WebRTC traffic, including dynamic UDP ports. Guest Wi-Fi may isolate devices.
- On macOS, the host needs **Accessibility** and **Screen & System Audio Recording** (called **Screen Recording** on earlier versions) in **System Settings → Privacy & Security**. Restart Electerm if prompted.
- Electerm installs RobotJS for mouse and keyboard control. If its native module is missing or cannot load, you can still use Electerm and connect as a viewer, but you cannot host a session.
- On Linux, hosting requires an X11 session and the XTest library (`libxtst6` on Ubuntu). On x64 and ARM64, standard packages require glibc 2.29 or newer for RobotJS. Legacy packages use [RobotJS builds for Ubuntu 18.04](https://github.com/electerm/robotjs-prebuild) that work with glibc 2.27. ARMv7, RISC-V, PowerPC and LoongArch support viewing only.
- On Windows, control is limited to applications the running user can control.

Sessions require a private IPv4 network and an unlocked desktop. If the desktop is locked at startup, unlock it and start listening manually. There is no relay, audio, clipboard sync or file transfer. Changes to the display configuration can end the session.

On Linux, Electerm checks for screen lock every half second. Some X11 screen lockers do not report their state to Electron. Stop sharing before locking or leaving the computer.

Remote sends key positions using the host's keyboard layout. RobotJS can only map printable keys with a single ASCII character. Electerm skips unsupported keys such as `ß` on a German keyboard. If the host's keyboard layout is unavailable, Electerm assumes a US layout.

Linux and macOS hosts ignore Num Lock and the context menu key. Linux hosts also ignore Caps Lock. Use Shift for uppercase letters. macOS hosts skip Print Screen, Insert and F21 through F24.

Linux hosts emulate the numeric keypad using the main keyboard. Windows hosts also emulate keypad division this way. If a character requires Shift on the host, use the main keyboard with Shift. For example, use Shift+7 for `/` on a German layout.

## Running from source

If an older npm version tries to compile RobotJS and fails because the build machine lacks X11 headers, run `ROBOTJS=1 npm install` on Linux. This skips the RobotJS native build check for that install. Hosting still requires a working binary for the target machine.
