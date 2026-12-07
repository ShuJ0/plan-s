# Sandbox profiles for `deploy/box`

These two files are the upstream OpenMausBot sandbox profiles, copied unchanged:

- `seccomp-omb-home.json`
- `omb-home-narrow.apparmor`

They come from [milind-soni/OpenMausBot](https://github.com/milind-soni/OpenMausBot) at commit
`f72c0581f2ba3f580129ae3d10eb51da5e3b2ff2`, under `connector/profiles/`. OpenMausBot is Apache-2.0,
the same license as this Workbench tree; see [`../../../LICENSE`](../../../LICENSE) and the upstream
[LICENSE](https://github.com/milind-soni/OpenMausBot/blob/f72c0581f2ba3f580129ae3d10eb51da5e3b2ff2/LICENSE).

`deploy/install.sh` downloads them into the installed box folder and `prepare-host.sh` installs them on
the host as `/etc/mausbot/seccomp-omb-home.json` and `/etc/apparmor.d/omb-home-narrow`.
`deploy/box/compose.box.yaml` names both in the server container's `security_opt`: they allow bubblewrap's
user namespaces and mounts and refuse what it never needs.
