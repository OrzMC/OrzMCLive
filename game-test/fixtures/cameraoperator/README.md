# CameraOperator CI fixture

This directory is reserved for the isolated T2 integration test.

Place the locally verified CameraOperator 2.1.1 JAR here with this exact filename:

`CameraOperator-Spigot-2.1.1.jar`

The T2 workflow checks the SHA-256 before handing the JAR to Paper. The official SpigotMC download endpoint returned HTTP 403 from GitHub-hosted Actions, so CI does not download from third-party mirrors or bypass the checksum gate.

- Official resource: https://www.spigotmc.org/resources/cameraoperator.139440/
- Expected SHA-256: `891d6334b2366a70a8e3fb9144c3682f80a6fccd931d26b1fa2778100009577f`
- Locally supplied file checked: 41,463 bytes; SHA-256 matched.
- Tested server baseline: Paper 26.2 / Java 25
- Usage: CI test only; never copied into a production deployment.

The JAR is not yet committed. Once it is added at this path, the dedicated T2 workflow can run without contacting the SpigotMC download endpoint.
