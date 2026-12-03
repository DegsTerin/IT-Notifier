FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /source

COPY src/ ./src/
RUN dotnet restore src/ITNotifier.Worker/ITNotifier.Worker.csproj
RUN dotnet publish src/ITNotifier.Worker/ITNotifier.Worker.csproj \
    --configuration Release \
    --output /app/publish \
    --no-restore

FROM mcr.microsoft.com/dotnet/runtime:10.0 AS runtime
WORKDIR /app

COPY --from=build /app/publish/ ./

ENV DOTNET_ENVIRONMENT=Production

USER $APP_UID
ENTRYPOINT ["dotnet", "ITNotifier.Worker.dll"]
