@echo off
rem Starts the fud00 local theme site + API on http://127.0.0.1:6767
cd /d "%~dp0.."
node theme-server\server.mjs
