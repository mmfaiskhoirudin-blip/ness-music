# NESS Mobile v2.1 R8 & ProGuard Rules
-keep class io.github.ness.mobile.** { *; }

# NewPipeExtractor + Rhino JS Cipher + Protobuf + Jsoup + Nanojson
-keep class org.schabi.newpipe.** { *; }
-keep class org.mozilla.javascript.** { *; }
-keep class org.mozilla.classfile.** { *; }
-keep class com.grack.nanojson.** { *; }
-keep class com.google.protobuf.** { *; }
-dontwarn org.mozilla.javascript.**
-dontwarn javax.lang.model.**
-dontwarn java.awt.**
-dontwarn javax.swing.**
-dontwarn org.codehaus.mojo.**

# Media3 & OkHttp & Guava
-keep class androidx.media3.** { *; }
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn com.google.common.**
