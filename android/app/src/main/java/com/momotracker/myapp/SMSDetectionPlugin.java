package com.momotracker.myapp;

import android.Manifest;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.provider.Settings;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
    name = "SMSDetection",
    permissions = {
        @Permission(
            alias = "sms",
            strings = {
                Manifest.permission.READ_SMS,
                Manifest.permission.RECEIVE_SMS
            }
        )
    }
)
public class SMSDetectionPlugin extends Plugin {

    private boolean hasReadSmsPermission() {
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_SMS)
            == PackageManager.PERMISSION_GRANTED;
    }

    private boolean hasAllSmsPermissions() {
        return hasReadSmsPermission()
            && ContextCompat.checkSelfPermission(getContext(), Manifest.permission.RECEIVE_SMS)
                == PackageManager.PERMISSION_GRANTED;
    }

    @PluginMethod
    public void checkSmsPermissionNative(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", hasReadSmsPermission());
        call.resolve(ret);
    }

    @PluginMethod
    public void requestPermissions(PluginCall call) {
        if (hasAllSmsPermissions()) {
            JSObject ret = new JSObject();
            ret.put("sms", "granted");
            call.resolve(ret);
        } else {
            requestPermissionForAlias("sms", call, "permissionsCallback");
        }
    }

    @PermissionCallback
    private void permissionsCallback(PluginCall call) {
        JSObject ret = new JSObject();
        if (hasReadSmsPermission()) {
            ret.put("sms", "granted");
        } else {
            ret.put("sms", "denied");
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void listInboxSMS(final PluginCall call) {
        if (!hasReadSmsPermission()) {
            call.reject("SMS permission denied");
            return;
        }

        final int offset = Math.max(0, call.getInt("offset", 0));
        final int limit = Math.max(1, Math.min(1000, call.getInt("limit", 500)));
        final long minDateMs = call.getDouble("minDateMs", 0.0).longValue();

        new Thread(() -> {
            Cursor cur = null;
            try {
                ContentResolver resolver = getContext().getContentResolver();
                Uri uri = Uri.parse("content://sms/inbox");
                String[] projection = new String[] { "_id", "address", "body", "date", "date_sent", "read", "type" };
                String selection = minDateMs > 0 ? "date >= ?" : null;
                String[] selectionArgs = minDateMs > 0 ? new String[] { String.valueOf(minDateMs) } : null;

                cur = resolver.query(uri, projection, selection, selectionArgs, "date DESC");
                JSArray messages = new JSArray();
                int totalCount = 0;
                boolean hasMore = false;

                if (cur != null) {
                    totalCount = cur.getCount();
                    if (offset < totalCount && cur.moveToPosition(offset)) {
                        int idIdx = cur.getColumnIndex("_id");
                        int addrIdx = cur.getColumnIndex("address");
                        int bodyIdx = cur.getColumnIndex("body");
                        int dateIdx = cur.getColumnIndex("date");
                        int dateSentIdx = cur.getColumnIndex("date_sent");
                        int readIdx = cur.getColumnIndex("read");
                        int typeIdx = cur.getColumnIndex("type");

                        int count = 0;
                        do {
                            JSObject item = new JSObject();
                            if (idIdx >= 0 && !cur.isNull(idIdx)) item.put("_id", cur.getLong(idIdx));
                            item.put("address", (addrIdx >= 0 && !cur.isNull(addrIdx)) ? cur.getString(addrIdx) : "");
                            item.put("body", (bodyIdx >= 0 && !cur.isNull(bodyIdx)) ? cur.getString(bodyIdx) : "");
                            if (dateIdx >= 0 && !cur.isNull(dateIdx)) item.put("date", cur.getLong(dateIdx));
                            if (dateSentIdx >= 0 && !cur.isNull(dateSentIdx)) item.put("date_sent", cur.getLong(dateSentIdx));
                            if (readIdx >= 0 && !cur.isNull(readIdx)) item.put("read", cur.getInt(readIdx));
                            if (typeIdx >= 0 && !cur.isNull(typeIdx)) item.put("type", cur.getInt(typeIdx));
                            messages.put(item);
                            count++;
                        } while (count < limit && cur.moveToNext());

                        hasMore = (offset + count) < totalCount;
                    }
                }

                JSObject result = new JSObject();
                result.put("messages", messages);
                result.put("totalCount", totalCount);
                result.put("hasMore", hasMore);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Failed to read SMS inbox: " + e.getMessage(), e);
            } finally {
                if (cur != null) {
                    try {
                        cur.close();
                    } catch (Exception ignored) {}
                }
            }
        }).start();
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
        Uri uri = Uri.fromParts("package", getContext().getPackageName(), null);
        intent.setData(uri);
        getContext().startActivity(intent);
        call.resolve();
    }
}
