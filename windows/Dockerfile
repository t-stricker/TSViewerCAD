# Build-Umgebung für die Windows-Version (läuft auf macOS/Linux/Windows, arm64 und x64)
FROM mcr.microsoft.com/dotnet/sdk:8.0
RUN apt-get update && apt-get install -y --no-install-recommends nsis zip imagemagick && rm -rf /var/lib/apt/lists/*
ENV DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1
