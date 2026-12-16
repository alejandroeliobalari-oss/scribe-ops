# One web codebase, wrapped for Mac and Android

The app is a single shadcn/React web app. The Mac app and Android app are thin wrappers around it, and the only native code is the Android home-screen widget (open shifts + today's coverage). shadcn is web-only, so separate native apps would have meant three UIs and dropping shadcn on two of them. There is no Mac widget: the Mac app is already on screen at the desk, and a widget would add a second native codebase.
