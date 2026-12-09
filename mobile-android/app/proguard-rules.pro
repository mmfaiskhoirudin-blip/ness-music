# Keep NESS Mobile model classes & Media3 service entrypoints intact if minification is enabled later.
-keep class io.github.ness.mobile.player.NessPlaybackService { *; }
-keep class io.github.ness.mobile.data.** { *; }
