#!/bin/sh
# Builds the Mods Menu plugin with Mono's mcs.
# REFS must point at a folder with the game's Managed DLLs plus BepInEx.dll and 0Harmony.dll
# (e.g. <game>/FamilyTime_Data/Managed + <game>/BepInEx/core). They are not in this repo.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
REFS="${REFS:?set REFS to a folder containing the game and BepInEx reference DLLs}"
CORLIB="$HERE/../vendor/corlibs/6000.2.12f1/win"
OUT="$HERE/../vendor/plugins/FamilyTimeModsMenu"
mkdir -p "$OUT"
mcs -target:library -nostdlib -noconfig -langversion:7.2 -optimize+ -nowarn:618 \
  -out:"$OUT/FamilyTimeModsMenu.dll" \
  -r:"$CORLIB/mscorlib.dll" -r:"$CORLIB/System.dll" -r:"$CORLIB/System.Core.dll" \
  -r:"$REFS/UnityEngine.CoreModule.dll" -r:"$REFS/UnityEngine.UI.dll" -r:"$REFS/UnityEngine.UIModule.dll" \
  -r:"$REFS/Unity.TextMeshPro.dll" -r:"$REFS/UnityEngine.TextRenderingModule.dll" -r:"$REFS/UnityEngine.dll" \
  -r:"$REFS/Assembly-CSharp.dll" -r:"$REFS/BepInEx.dll" -r:"$REFS/0Harmony.dll" -r:"$REFS/Unity.InputSystem.dll" \
  "$HERE/ModsMenu/ModsMenuPlugin.cs"
echo "Built $OUT/FamilyTimeModsMenu.dll"
