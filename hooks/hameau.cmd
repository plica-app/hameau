@echo off
rem hameau, under Windows: runs hameau.mjs, next to this file. `node` is never looked for in the
rem current folder, where a repository could have put a node.exe of its own.
setlocal
set "NoDefaultCurrentDirectoryInExePath=1"
node "%~dp0hameau.mjs" %*
exit /b %ERRORLEVEL%
