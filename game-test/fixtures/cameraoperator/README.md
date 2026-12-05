# CameraOperator CI fixture

This directory contains the locally supplied original CameraOperator 2.1.1 JAR used only by the isolated T2 workflow.

The workflow verifies the SHA-256 before handing the JAR to Paper. The official SpigotMC download endpoint returned HTTP 403 from GitHub-hosted Actions, so CI does not download from third-party mirrors or bypass the checksum gate.

- Official resource: https://www.spigotmc.org/resources/cameraoperator.139440/
- Expected SHA-256: `891d6334b2366a70a8e3fb9144c3682f80a6fccd931d26b1fa2778100009577f`
- Committed file: `CameraOperator-Spigot-2.1.1.jar` (41,463 bytes); SHA-256 verified locally and in every T2 run.
- Tested server baseline: Paper 26.2 build 135 / Java 25
- Usage: isolated CI only; never copied into a production deployment.
