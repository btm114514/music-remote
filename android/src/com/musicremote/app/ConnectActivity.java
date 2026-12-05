package com.musicremote.app;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.text.TextUtils;
import android.view.KeyEvent;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.TextView;
import android.widget.Toast;

import java.util.List;

/** 连接页：自动发现电脑，或手动填写地址。 */
public class ConnectActivity extends Activity {

    private EditText input;
    private Button scanBtn;
    private Button connectBtn;
    private TextView statusText;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_connect);

        input = (EditText) findViewById(R.id.serverInput);
        scanBtn = (Button) findViewById(R.id.scanBtn);
        connectBtn = (Button) findViewById(R.id.connectBtn);
        statusText = (TextView) findViewById(R.id.statusText);

        final String saved = Prefs.getServer(this);
        if (!TextUtils.isEmpty(saved)) {
            input.setText(saved);
            input.setSelection(input.getText().length());
            statusText.setText(getString(R.string.connect_saved, saved));
        } else {
            statusText.setText(R.string.connect_none);
        }

        connectBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                openSaved(input.getText().toString());
            }
        });

        scanBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                startScan();
            }
        });

        input.setOnEditorActionListener(new TextView.OnEditorActionListener() {
            @Override
            public boolean onEditorAction(TextView v, int actionId, KeyEvent event) {
                if (actionId == EditorInfo.IME_ACTION_GO) {
                    openSaved(input.getText().toString());
                    return true;
                }
                return false;
            }
        });
    }

    private void startScan() {
        hideKeyboard();
        scanBtn.setEnabled(false);
        scanBtn.setText("寻找中…");
        statusText.setText(R.string.scan_running);

        new Thread(new Runnable() {
            @Override
            public void run() {
                List<Discovery.Server> found = Discovery.scanOnce(ConnectActivity.this);
                final String message;
                final String address;
                if (found.isEmpty()) {
                    message = getString(R.string.scan_notfound);
                    address = null;
                } else {
                    Discovery.Server first = found.get(0);
                    address = first.address();
                    message = getString(R.string.scan_found, first.label());
                }

                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        scanBtn.setEnabled(true);
                        scanBtn.setText(R.string.connect_scan);
                        statusText.setText(message);
                        if (address != null) {
                            input.setText(address);
                            input.setSelection(input.getText().length());
                            openSaved(address);
                        }
                    }
                });
            }
        }).start();
    }

    private void openSaved(String raw) {
        String server = Prefs.normalize(raw);
        if (server == null) {
            Toast.makeText(this, R.string.toast_bad_address, Toast.LENGTH_SHORT).show();
            return;
        }
        Prefs.setServer(this, server);
        hideKeyboard();

        Intent intent = new Intent(this, MainActivity.class);
        intent.putExtra(MainActivity.EXTRA_SERVER, server);
        startActivity(intent);
        finish();
    }

    private void hideKeyboard() {
        try {
            InputMethodManager imm = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
            if (imm != null && getCurrentFocus() != null) {
                imm.hideSoftInputFromWindow(getCurrentFocus().getWindowToken(), 0);
            }
        } catch (Exception ignored) {
            // ignore
        }
    }
}
