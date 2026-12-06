@echo off
cd /d "%~dp0"
node scripts\test-alert.js > test-alert-ketqua.txt 2>&1
type test-alert-ketqua.txt
pause
