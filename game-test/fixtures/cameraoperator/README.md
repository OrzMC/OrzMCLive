# CameraOperator CI fixture

This directory is reserved for the isolated T2 integration test. The workflow downloads CameraOperator 2.1.1 from the official SpigotMC resource endpoint into this directory at runtime and verifies the exact SHA-256 before loading it.

- Official resource: https://www.spigotmc.org/resources/cameraoperator.139440/
- Download endpoint used by CI: https://www.spigotmc.org/resources/cameraoperator.139440/download?version=655264
- Expected SHA-256: `891d6334b2366a70a8e3fb9144c3682f80a6fccd931d26b1fa2778100009577f`
- Tested server baseline: Paper 26.2 / Java 25
- Usage: CI test only; never copied into a production deployment.

The JAR is not committed in this repository. A locally supplied copy was independently checked against the same SHA-256 before this test was prepared. If the official endpoint stops serving the exact file, the checksum gate fails closed.
