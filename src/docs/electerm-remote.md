# Electerm Remote

Use two Electerm desktop apps. **LAN** is the default and needs no account or server. **remote.electerm.org** and **Custom server** support one-time invitations and reusable links. **Once you start sharing over the Internet, anyone with the link and a valid password can immediately see your primary display and control your keyboard and mouse.** Share access only with people you trust.

## Start listening when Electerm opens

Electerm remembers the last mode you selected in **Settings → Electerm Remote** on this computer. It keeps your LAN address and port and your custom server address when you switch modes.

Turn on **Start listening when Electerm opens** to start the selected mode automatically after login. The switch is off by default and applies to all three modes. In either Internet mode, viewers with the link and a valid password can connect as soon as Electerm starts listening. Stopping the host leaves the switch unchanged. If the saved address is unavailable, choose another address in Settings.

All windows share the host settings. Only the first window starts listening automatically. You can start sharing manually in any window when the host is idle. Other windows show the host status. Choose **Show host window** to copy an invitation or stop sharing. Closing the host window stops sharing. Viewer tabs and their session lists belong to the window where you opened them.

You can drag a viewer tab to a new window before connecting or after disconnecting. A connecting or connected tab stays in its original window. To reconnect with a one-time link, ask the host for a new invitation.

## Share over the Internet

Both computers need a version with Internet support. The official preview runs at `remote.electerm.org:443`. It allows ten simultaneous pairs and shares 100 GB of server egress per UTC day across all users. Direct WebRTC media does not use this allowance. At the daily limit, invitations and sessions end. Try again after 00:00 UTC or [deploy your own server](https://github.com/electerm/electerm-remote-server) and create a fresh invitation in **Custom server**.

1. On the host, open **Settings → Electerm Remote**. For your own server, select **Custom server** and enter its IPv4 address and port, for example `203.0.113.10:8443`. The default [self-hosted setup](https://github.com/electerm/electerm-remote-server) handles certificates automatically. No domain is required. You can also select **remote.electerm.org** for a free session of up to five minutes.
2. For a one-time invitation, leave the default temporary password mode enabled. For a reusable link, save a **Static password** (12–256 characters). All three modes share the same password settings. With **Static password + Temporary password**, either password works with the reusable link. Each new Internet invitation generates a fresh temporary password.
3. Select **Start sharing**. If prompted, [verify the server fingerprint](#verify-a-custom-server) before continuing. Send the complete link over a trusted channel and share the password separately. On the viewer, paste the link into **Quick Connect**, check the server address and enter the password. The session starts automatically once Electerm verifies the password.
4. On the host, use **Sessions** to see when the session ends or to disconnect the viewer. Choose **Stop sharing** to end the session and stop listening.

### Verify a custom server

On the first connection to a self-signed server, compare the full `SHA256` fingerprint in Electerm with the **Server public key fingerprint** in the broker's startup log. Use the server console or a trusted SSH session. Choose **Trust and remember** only if they match. Otherwise, cancel. Start sharing manually once before enabling automatic startup.

Electerm saves the public key fingerprint for that address and port in the local desktop profile. Renewing the certificate with the same key preserves trust. The official service and custom servers with publicly trusted certificates, such as `remote.example.org:443`, continue to use normal certificate checks. Omitting the port selects `443`.

Invitations from a verified self-signed server include `#sha256=…`. Keep that part when copying the link. The viewer checks the fingerprint automatically for this connection. Opening a link never adds or replaces a trusted server. With an older link that has no fingerprint, the viewer may also have to compare the fingerprint with the server operator.

**If a key changes, Electerm blocks the connection.** Check with the server operator first. After confirming an intentional replacement through a trusted channel, disconnect from that server and open **Settings → Electerm Remote → Custom server → Trusted servers**. Choose **Forget** for the old key, then reconnect manually and verify the new fingerprint. Ask for a fresh link and update any bookmarks that contain the old fingerprint.

### Save an Internet bookmark

On the viewer, choose **New bookmark** in the session toolbar or paste the full **Static link** into the **Host** field of an **Electerm Remote** bookmark. Give it a name and optionally enter the static password. Leaving the password blank prompts you on each connection. The toolbar never copies the password you used to connect. Open the bookmark next time to skip Quick Connect.

The link uses `electerm-remote://server:port/host/<64 hex digits>`. It contains no password. The same desktop profile generates a different address for each server. Updating the password preserves these addresses. Deleting it retires all of them, even if you later set the same password. Both desktops and the custom broker must support static links.

One-time links use `/join/<32 hex digits>` and cannot be bookmarked. Create a new invitation after each attempt. For a static link, the host resumes listening after a failed login or when the viewer disconnects. Stop sharing to go offline. Waiting expires after ten minutes by default. Authentication and setup have a 60-second deadline. After a timeout or session limit, start sharing again using the same static link.

The server reserves one slot per pair and starts the session clock when both control channels open. If the pool is full, try later or [deploy your own server](https://github.com/electerm/electerm-remote-server). For a local test on one computer, run the broker and enter `127.0.0.1:8787` as the custom server.

The broker sees connection timing and IP addresses. The apps authenticate each other over an inner TLS connection before exchanging WebRTC session details. Direct WebRTC connections reveal network addresses to the other peer. **Hide IP** only masks the display. A server can configure STUN to discover addresses and TURN for networks that block direct connections. Only `127.0.0.1` uses plain WebSocket transport to the broker. Other addresses require WSS.

## Share on a LAN

Both computers need a version that supports password authentication. **On a LAN, anyone with the password can immediately see the host’s primary display and control its keyboard and mouse.** Share it only with someone you trust.

### Choose a password on the host

Open **Settings → Electerm Remote**, click the desktop icon in the left sidebar, or select **Electerm Remote Host** below the **Host** field in an Electerm Remote bookmark. Stop listening before changing the password.

- **Temporary password** is the default. Settings shows it in plain text while the host is idle or listening. Share it privately. It refreshes automatically every 30 minutes, and you can reconnect with it until it changes. Click the refresh button beside it to replace it immediately. The password is hidden during screen sharing. Expiration blocks new connections with the old password and leaves an active session connected.
- **Static password** is selected when you set a static password. Enter a unique password of 12 to 256 characters and click **Save password**. The host keeps only a local verification record, so it cannot generate a Quick Connect link for that password. Share the address and port with the viewer and provide the password separately.
- **Static password + Temporary password** lets a regular viewer keep using a saved static password while another viewer can use the current temporary password. Either password works in the same viewer password field. Only one viewer can connect at a time. Refreshing the temporary password leaves the static password unchanged.

Switching between the two static password options preserves the saved password. Click **Delete** beside the static password to return to temporary passwords only.

### Connect

On the host, select a private IPv4 address reachable from the viewer and click **Start sharing**. When the status reads **Waiting for connection**, choose how to connect.

- **Temporary password link** — When temporary passwords are enabled, click the copy icon beside **Quick Connect** or select the whole link and use **Copy**. **The clipboard contains the full address and temporary password.** Share the link privately. Paste it into **Quick Connect** on the viewer and press Enter. The link expires when the temporary password changes.
- **Address only** — Enter `electerm-remote://192.168.1.10:7443` in Quick Connect with the host's address and port. Enter the password when prompted.
- **Bookmark** — Create an **Electerm Remote** bookmark on the viewer with the host address and port. Optionally save the static password for automatic connection. For a temporary password, leave the bookmark password blank. Choose **Save and connect**.

Click inside the video to send keyboard input. Click **Stop sharing** on the host to stop the session and listener. Disconnecting from the viewer leaves the host ready for a new connection.

With **Hide IP** enabled, Electerm masks addresses in session details and Quick Connect previews. Open the LAN address list to see the available addresses.

### Manage LAN sessions

The sidebar badge counts active connections. Click the icon or open **Settings → Electerm Remote → Sessions** to see each connected computer and when it connected. **Incoming** means someone is controlling this computer. **Outgoing** means you are viewing another computer.

**Disconnect** ends only the selected session. Disconnecting an incoming viewer leaves the host listening, so the viewer can reconnect with a valid password. Use **Stop sharing** to disconnect the viewer and stop listening.

### LAN host status

**Ready** means the host is idle. **Waiting for connection** means it is listening for one viewer without a time limit. An incorrect password leaves the listener running. Use **Stop listening** to close it.

## Video quality and keyboard shortcuts

During a LAN or Internet session, use the selector next to **Disconnect** to change video quality until you reconnect. For LAN and static Internet connections, you can also set **Video quality** in the viewer's bookmark. Older hosts keep their own settings and have no live selector.

| Preset | Maximum video size | Frame rate limit | Bitrate limit | When to use it |
| --- | --- | --- | --- | --- |
| 720p | 1280 × 720 | 15 fps | 2 Mbps | A slower connection |
| 1080p (default) | 1920 × 1080 | 30 fps | 8 Mbps | Everyday use |
| 4K | 3840 × 2160 | 30 fps | 30 Mbps | Reading small text on a fast LAN |

The 4K preset favors detail over frame rate. Actual video size and bitrate depend on the host display, encoder and connection. If typing or scrolling feels delayed, try a lower preset.

Click the video before using a shortcut. By default, Ctrl+C sends Ctrl+C. Enable **Ctrl ⇄ Cmd** in the bookmark to swap both left and right keys. For example, Cmd+C on a Mac viewer sends Ctrl+C to Windows or Linux, and Ctrl+C on a Windows or Linux viewer sends Cmd+C to a Mac. The Windows or Super key corresponds to Cmd. Copy and paste use the host's clipboard.

## Requirements

- **LAN** requires private IPv4 connectivity. Electerm uses TCP port `7443` by default for TLS signaling and WebRTC for the display and input. The firewall must allow direct WebRTC traffic, including dynamic UDP ports. Guest Wi-Fi may isolate devices.
- **Internet** requires outbound WebSocket access to the server and a working direct or relayed WebRTC route. Neither desktop needs to publish port `7443`.
- On macOS, the host needs **Accessibility** and **Screen & System Audio Recording** (called **Screen Recording** on earlier versions) in **System Settings → Privacy & Security**. Restart Electerm if prompted.
- Electerm installs RobotJS for mouse and keyboard control. If its native module is missing or cannot load, you can still use Electerm and connect as a viewer, but you cannot host a session.
- On Linux, hosting requires an X11 session and the XTest library (`libxtst6` on Ubuntu). On x64 and ARM64, standard packages require glibc 2.29 or newer for RobotJS. Legacy packages use [RobotJS builds for Ubuntu 18.04](https://github.com/electerm/robotjs-prebuild) that work with glibc 2.27. ARMv7, RISC-V, PowerPC and LoongArch support viewing only.
- On Windows, control is limited to applications the running user can control.

Start sharing while the host is unlocked. If the desktop is locked when Electerm opens, unlock it and start listening manually.

**Locking the host leaves sharing on.** Existing sessions stay connected and new viewers can connect with a valid password while the listener is available. The host operating system controls screen capture and keyboard and mouse access while locked. Connecting does not unlock the computer. Invitation and session time limits still apply.

Choose **Stop listening** or **Stop sharing** to end access. Locking the viewer or suspending either computer ends the session. On Linux, Electerm checks the viewer's lock state every half second. Some X11 screen lockers do not report their state to Electron.

Changes to the display configuration can end the session. There is no audio, clipboard sync or file transfer.

Remote sends key positions using the host's keyboard layout. RobotJS can only map printable keys with a single ASCII character. Electerm skips unsupported keys such as `ß` on a German keyboard. If the host's keyboard layout is unavailable, Electerm assumes a US layout.

Linux and macOS hosts ignore Num Lock and the context menu key. Linux hosts also ignore Caps Lock. Use Shift for uppercase letters. macOS hosts skip Print Screen, Insert and F21 through F24.

Linux hosts emulate the numeric keypad using the main keyboard. Windows hosts also emulate keypad division this way. If a character requires Shift on the host, use the main keyboard with Shift. For example, use Shift+7 for `/` on a German layout.

## Running from source

If an older npm version tries to compile RobotJS and fails because the build machine lacks X11 headers, run `ROBOTJS=1 npm install` on Linux. This skips the RobotJS native build check for that install. Hosting still requires a working binary for the target machine.
