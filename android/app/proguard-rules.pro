# Add project specific ProGuard rules here.

# Keep Capacitor Core and Plugins
-keep class com.getcapacitor.** { *; }
-keep interface com.getcapacitor.** { *; }
-keep class com.momotracker.myapp.** { *; }
-keep class * extends com.getcapacitor.Plugin { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod public *;
}

# Keep Cordova active plugin bridge and registered plugins
-keep class * extends org.apache.cordova.CordovaPlugin { *; }
-keep class org.apache.cordova.CordovaPlugin { *; }
-keep class org.apache.cordova.CallbackContext { *; }
-keep class org.apache.cordova.PluginResult { *; }
-keep class org.apache.cordova.PluginResult$Status { *; }
-keep interface org.apache.cordova.CordovaInterface { *; }
-keep interface org.apache.cordova.CordovaWebView { *; }

# Keep @JavascriptInterface methods
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# R8 size optimizations (Play Services Ads, Billing, and Play Update embed their own consumer rules)
-repackageclasses 'o'
-allowaccessmodification
-assumenosideeffects class android.util.Log {
    public static int d(...);
    public static int v(...);
}

# Preserve line numbers for stack traces
-keepattributes SourceFile,LineNumberTable
-keepattributes *Annotation*
-keepattributes JavascriptInterface
