For Windows 11, or Windows 10 version 2004 or later, on a 64-bit PC with a processor from Intel or AMD. Nothing else has to be installed.

1. Download the zip file, right-click it and choose **Extract All**.
2. Open the folder that this makes, then the folder `OpenDive` in it, and start `OpenDive.exe`. The program is not signed, so Windows warns about it. Click **More info**, then **Run anyway**.
3. The settings open. Pick a service, paste your key and press **Check and use**. If you have no key, press **See a demo without a model** to see what OpenDive does.

From then on, tap `Ctrl+Alt+Space`, type what you want and press `Enter`. If you would rather talk, first choose a service under **Talking** in the settings. Then hold the same keys while you speak. If you move the mouse, OpenDive lets go of it at once and waits for you.

GitHub built the zip file from the source code of this version. The file ending in `.sha256` holds the checksum of the zip file. If you want to build the program yourself, `npm run package` makes the folder that is inside this zip file. The [README](https://github.com/leejoong/opendive) says what OpenDive cannot do yet.
