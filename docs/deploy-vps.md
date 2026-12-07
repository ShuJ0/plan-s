# Deploying Workbench on a VPS

### Ubuntu 24.04 browser sandbox

Ubuntu 23.10 and later restrict unprivileged user namespaces with AppArmor, so Chrome's own sandbox cannot start inside a container or on a minimal server. Run Workbench's browser install command; it installs the libraries Chrome needs and an AppArmor profile pinned to the root-owned browser executable:

```sh
sudo openmausbot browser install --with-deps
```

The profile allows user namespaces and the mounts Chrome needs for that one executable, and nothing else. Restart Workbench after installing it. If the host still refuses the sandbox, the browser's diagnosis names the profile and the same link this page is reached from.
