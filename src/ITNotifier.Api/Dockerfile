FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /source

COPY src/ ./src/
RUN dotnet restore src/ITNotifier.Api/ITNotifier.Api.csproj
RUN dotnet publish src/ITNotifier.Api/ITNotifier.Api.csproj \
    --configuration Release \
    --output /app/publish \
    --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS runtime
WORKDIR /app

COPY --from=build /app/publish/ ./

ENV ASPNETCORE_ENVIRONMENT=Production
EXPOSE 5443

USER $APP_UID
ENTRYPOINT ["dotnet", "ITNotifier.Api.dll"]
