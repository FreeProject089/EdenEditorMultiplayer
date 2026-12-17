@echo off
rem Rebuild the translators sheet from the i18n data: build\i18n\EEM-translations.xlsx (and .csv).
cd /d "%~dp0.."
node tools\i18n_sheet.cjs
if errorlevel 1 (pause & exit /b 1)
start "" "build\i18n"
