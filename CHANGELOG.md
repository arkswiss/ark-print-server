# Changelog

All notable changes to ARK Print Server will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Security
- The server no longer hands out its token. The settings page asks for it.
- The settings page and its routes only answer on the computer running the server, never through the tunnel.
- Other websites can no longer read responses from the server.
- The printer address must be a private IPv4 address, and settings can no longer inject lines into `.env`.
- Startup fails with an example token or a token shorter than 16 characters.
- `.env` is readable by its owner only. `/health` and errors no longer show the printer address.
- Requests without a valid token are refused before their body is read.
- Labels, tokens and metadata stay out of the logs.
- Updated dependencies, Node.js 24 image and executables.

### Changed
- The server listens on `127.0.0.1` by default. Set `BIND_ADDRESS` (Docker) or `HOST` when the tunnel runs on another machine.
- `install.sh` keeps the existing `.env` and token when run again.
- `PRINTER_IP` has no default value anymore.

### Fixed
- An unreachable printer is reported as an error. It was reported as a success.
- Labels are sent one at a time, and a label that started printing is never sent twice.
- Raw ZPL (`application/x-zpl`) and `GET /api/health`, both used by ARK Stock, are supported.
- Without `AUTH_TOKEN`, the generated token is saved and stays the same after a restart.

### Removed
- Obsolete `extract-to-repo.sh`, `test-install.sh` and `README.old.md`.

## [1.0.1] - 2026-11-17

- Add subtle grain to the configuration backgrounds to reduce color banding.
- Store configuration and logs beside the standalone executable so it can start and save settings.

## [1.0.0] - 2025-10-10

### Added
- Initial release of ARK Print Server
- Express REST API with authentication
- Web UI for printer configuration
- TCP/IP communication with ZPL printers
- Automatic retry mechanism on connection failures
- Complete logging system with Winston
- Health check endpoint
- Queue management for print jobs
- Support for Windows, macOS, and Linux
- Token-based authentication
- Configuration management via web UI and API
- Test print functionality
- Multi-language support preparation
- Comprehensive documentation

### Security
- Secure token authentication for all API endpoints
- Token stored as private field in configuration
- HTTPS support via Cloudflare Tunnel
- No direct network exposure required

### Documentation
- Complete README with installation guide
- API documentation
- Troubleshooting section
- Security best practices
- Examples for all major operating systems
