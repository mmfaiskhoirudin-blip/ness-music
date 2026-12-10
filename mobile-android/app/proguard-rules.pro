# NESS Mobile & NewPipeExtractor keep rules
-keep class io.github.ness.mobile.player.NessPlaybackService { *; }
-keep class io.github.ness.mobile.data.** { *; }
-keep class org.mozilla.javascript.** { *; }
-keep class org.mozilla.classfile.ClassFileWriter
-dontwarn org.mozilla.javascript.tools.**
