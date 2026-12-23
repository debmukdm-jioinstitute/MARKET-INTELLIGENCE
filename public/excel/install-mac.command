#!/bin/sh
# Market Intelligence Model Studio: adds the Excel add-in for this Mac user only.
# To remove it, delete mi-model-studio.xml from the folder below.
DIR="$HOME/Library/Containers/com.microsoft.Excel/Data/Documents/wef"
if mkdir -p "$DIR" && curl -fsSL https://getmarketintelligence.in/excel/manifest.xml -o "$DIR/mi-model-studio.xml"; then
  echo "Model Studio installed. Quit Excel, open it again, then choose Insert, My Add-ins, Model Studio."
else
  echo "Installation failed. Check your internet connection and try again."
  exit 1
fi
