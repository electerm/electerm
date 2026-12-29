# SSH with a PKCS#11 smart card

Electerm uses an SSH agent to request signatures from the card. The private key stays on the device. The SSH server must already authorize the matching public key.

## macOS and Linux desktop

1. Connect the card and install its trusted PKCS#11 provider, such as OpenSC or YKCS11. Start Electerm with a running OpenSSH agent available through `SSH_AUTH_SOCK`.
2. Edit an SSH bookmark, enable **Use SSH agent** and leave the agent path empty. Open **Keys / PKCS#11** next to **SSH agent identity**.
3. If the key is already listed, skip to step 4. Otherwise enter the card PIN, click **Load provider…** and select the provider library. Electerm runs `/usr/bin/ssh-add -s` and passes the PIN on standard input. Only choose a library you trust.
4. Check the fingerprint against the public key you authorized and select it. Save the bookmark and connect. Leave the SSH password empty unless the server also requires a password. Agent forwarding is unnecessary for this login.

Loading a provider makes its keys available to other applications using that agent. To remove them, open **Keys / PKCS#11**, click **Unload provider…** and select the same library. This runs `ssh-add -e`. Closing Electerm does not unload the provider.

The bookmark saves the selected fingerprint. Electerm does not save the PIN or automatically load a library on connection. If the agent restarts or loses the key, load it again. If loading fails, check the agent's allowed provider paths and your card setup before retrying the PIN.

## Windows and custom agents

Use an SSH agent that already exposes the card's keys. Set the agent path to its socket or Windows named pipe, open **Keys / PKCS#11** and choose a key. You can also paste an OpenSSH public key or SHA256 fingerprint into **SSH agent identity**.

Electerm only loads and unloads providers through the default macOS or Linux agent. It does not call the Windows smart card API directly.
