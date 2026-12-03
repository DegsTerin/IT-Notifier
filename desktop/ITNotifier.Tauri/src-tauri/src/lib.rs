use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager,
    WindowEvent,
};
#[cfg(all(debug_assertions, windows))]
use tauri_plugin_deep_link::DeepLinkExt;

#[tauri::command]
fn play_system_sound(sound: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::System::Diagnostics::Debug::MessageBeep;

        // Win32 MB_* values accepted by MessageBeep.
        const MB_OK: u32 = 0x0000_0000;
        const MB_ICONHAND: u32 = 0x0000_0010;
        const MB_ICONQUESTION: u32 = 0x0000_0020;
        const MB_ICONEXCLAMATION: u32 = 0x0000_0030;
        const MB_ICONASTERISK: u32 = 0x0000_0040;

        let sound_type = match sound.as_str() {
            "Asterisk" => MB_ICONASTERISK,
            "Beep" => MB_OK,
            "Exclamation" => MB_ICONEXCLAMATION,
            "Hand" => MB_ICONHAND,
            "Question" => MB_ICONQUESTION,
            _ => return Err("Unsupported Windows system sound.".to_string()),
        };

        let played = unsafe { MessageBeep(sound_type) };
        if played == 0 {
            return Err("Windows could not play the selected system sound.".to_string());
        }
        return Ok(());
    }

    #[cfg(not(windows))]
    {
        let _ = sound;
        Err("System sounds are only supported by the Windows desktop application.".to_string())
    }
}

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn hide_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![play_system_sound])
        // The single-instance plugin must be registered before the deep-link plugin.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .app_name("IT-Notifier")
                .build(),
        )
        .plugin(tauri_plugin_deep_link::init())
        .setup(|app| {
            let show = MenuItem::with_id(
                app,
                "show",
                "Open IT-Notifier",
                true,
                None::<&str>,
            )?;
            let hide = MenuItem::with_id(
                app,
                "hide",
                "Hide window",
                true,
                None::<&str>,
            )?;
            let quit = MenuItem::with_id(
                app,
                "quit",
                "Exit IT-Notifier",
                true,
                None::<&str>,
            )?;
            let menu = Menu::with_items(app, &[&show, &hide, &quit])?;

            let icon = app
                .default_window_icon()
                .expect("The application icon must be configured")
                .clone();

            let _tray = TrayIconBuilder::new()
                .icon(icon)
                .tooltip("IT-Notifier")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => show_main_window(app),
                    "hide" => hide_main_window(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                })
                .build(app)?;

            // Register the configured scheme for local development. Bundled installs
            // register it through the Windows installer metadata.
            #[cfg(all(debug_assertions, windows))]
            app.deep_link().register_all()?;

            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .run(tauri::generate_context!())
        .expect("IT-Notifier desktop runtime failed");
}
