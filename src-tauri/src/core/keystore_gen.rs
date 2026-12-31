use crate::models::{JksGenerateRequest, JksInfoResult, JksInspectRequest};
use regex::Regex;
use std::fs;
use std::path::Path;
use std::process::Command;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn escape_dname_value(value: &str) -> String {
    let mut escaped = String::with_capacity(value.len());
    for ch in value.trim().chars() {
        match ch {
            ',' | '=' | '+' | '<' | '>' | '#' | ';' | '"' | '\\' => {
                escaped.push('\\');
                escaped.push(ch);
            }
            _ => escaped.push(ch),
        }
    }
    escaped
}

fn build_dname(req: &JksGenerateRequest) -> String {
    let pairs = [
        ("CN", req.cn.trim()),
        ("OU", req.ou.trim()),
        ("O", req.o.trim()),
        ("L", req.l.trim()),
        ("ST", req.st.trim()),
        ("C", req.c.trim()),
    ];

    let parts: Vec<String> = pairs
        .iter()
        .filter(|(_, v)| !v.is_empty())
        .map(|(k, v)| format!("{}={}", k, escape_dname_value(v)))
        .collect();

    if parts.is_empty() {
        "CN=Android".to_string()
    } else {
        parts.join(", ")
    }
}

pub fn decode_process_bytes(bytes: &[u8]) -> String {
    if let Ok(s) = std::str::from_utf8(bytes) {
        return s.to_string();
    }
    let (cow, _, _) = encoding_rs::GBK.decode(bytes);
    cow.into_owned()
}

fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = chunk.get(1).copied().unwrap_or(0) as u32;
        let b2 = chunk.get(2).copied().unwrap_or(0) as u32;
        let triple = (b0 << 16) | (b1 << 8) | b2;

        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

/// Computes Android Key Hash (Base64 of raw SHA-1 bytes, matching
/// `keytool -exportcert | openssl sha1 -binary | openssl base64`).
fn compute_key_hash_from_sha1(sha1_hex: &str) -> Option<String> {
    let hex_only: String = sha1_hex
        .chars()
        .filter(|c| c.is_ascii_hexdigit())
        .collect();
    if hex_only.len() != 40 {
        return None;
    }
    let mut bytes = Vec::with_capacity(20);
    for i in (0..40).step_by(2) {
        let byte = u8::from_str_radix(&hex_only[i..i + 2], 16).ok()?;
        bytes.push(byte);
    }
    Some(base64_encode(&bytes))
}

pub fn generate_jks(req: &JksGenerateRequest, keytool_path: &str) -> Result<JksInfoResult, String> {
    let output_path = req.output_path.trim();
    if output_path.is_empty() {
        return Err("请先选择 JKS 文件的保存路径".to_string());
    }
    if req.store_password.len() < 6 {
        return Err("Keystore 密码至少需要 6 个字符".to_string());
    }
    if req.key_alias.trim().is_empty() {
        return Err("请输入 Key Alias（密钥别名）".to_string());
    }
    if req.key_password.len() < 6 {
        return Err("Key 密码至少需要 6 个字符".to_string());
    }
    if req.validity_years == 0 || req.validity_years > 100 {
        return Err("证书有效期需在 1 ~ 100 年之间".to_string());
    }

    let path = Path::new(output_path);
    if path.exists() {
        if !req.overwrite {
            return Err(format!(
                "目标文件已存在：{}。为防止误删正式签名证书，已拦截覆盖操作，请更换路径或显式允许覆盖。",
                output_path
            ));
        }
        fs::remove_file(path).map_err(|e| format!("删除旧文件失败: {}", e))?;
    }

    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            fs::create_dir_all(parent).map_err(|e| format!("创建目标目录失败: {}", e))?;
        }
    }

    let store_type = match req.store_type.trim().to_ascii_uppercase().as_str() {
        "PKCS12" => "PKCS12",
        _ => "JKS",
    };

    if store_type == "PKCS12" && req.store_password != req.key_password {
        return Err("PKCS12 格式要求 Key 密码与 Keystore 密码保持一致".to_string());
    }

    let key_alg = if req.key_alg.trim().is_empty() {
        "RSA"
    } else {
        req.key_alg.trim()
    };
    let key_size = if req.key_size == 0 {
        2048
    } else {
        req.key_size
    };
    let validity_days = req.validity_years.saturating_mul(365);
    let dname = build_dname(req);

    let mut cmd = Command::new(keytool_path);
    cmd.args([
        "-J-Dfile.encoding=UTF-8",
        "-J-Duser.language=en",
        "-genkeypair",
        "-v",
        "-keystore",
        output_path,
        "-storetype",
        store_type,
        "-alias",
        req.key_alias.trim(),
        "-keyalg",
        key_alg,
        "-keysize",
        &key_size.to_string(),
        "-validity",
        &validity_days.to_string(),
        "-dname",
        &dname,
        "-storepass:env",
        "KEYTOOL_STOREPASS",
        "-keypass:env",
        "KEYTOOL_KEYPASS",
    ])
    .env("KEYTOOL_STOREPASS", &req.store_password)
    .env("KEYTOOL_KEYPASS", &req.key_password);

    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let output = cmd
        .output()
        .map_err(|e| format!("无法执行 keytool ({}): {}", keytool_path, e))?;

    if !output.status.success() {
        let stderr = decode_process_bytes(&output.stderr);
        let stdout = decode_process_bytes(&output.stdout);
        let detail = if !stderr.trim().is_empty() {
            stderr.trim().to_string()
        } else {
            stdout.trim().to_string()
        };
        return Err(format!("生成 JKS 失败：{}", detail));
    }

    inspect_jks(
        &JksInspectRequest {
            file_path: output_path.to_string(),
            store_password: req.store_password.clone(),
            key_alias: Some(req.key_alias.trim().to_string()),
        },
        keytool_path,
    )
}

pub fn inspect_jks(req: &JksInspectRequest, keytool_path: &str) -> Result<JksInfoResult, String> {
    let path = Path::new(req.file_path.trim());
    if !path.is_file() {
        return Err(format!("证书文件不存在: {}", req.file_path));
    }

    let mut cmd = Command::new(keytool_path);
    cmd.args([
        "-J-Dfile.encoding=UTF-8",
        "-J-Duser.language=en",
        "-list",
        "-v",
        "-keystore",
        req.file_path.trim(),
        "-storepass:env",
        "KEYTOOL_STOREPASS",
    ])
    .env("KEYTOOL_STOREPASS", &req.store_password);

    if let Some(alias) = req.key_alias.as_deref().map(str::trim) {
        if !alias.is_empty() {
            cmd.args(["-alias", alias]);
        }
    }

    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let output = cmd
        .output()
        .map_err(|e| format!("无法执行 keytool 读取证书信息: {}", e))?;

    let stdout = decode_process_bytes(&output.stdout);
    let stderr = decode_process_bytes(&output.stderr);

    if !output.status.success() {
        let detail = if !stderr.trim().is_empty() {
            stderr.trim().to_string()
        } else {
            stdout.trim().to_string()
        };
        return Err(format!("读取证书失败（请检查密码或 Alias）：{}", detail));
    }

    let capture = |pattern: &str| -> Option<String> {
        Regex::new(pattern)
            .ok()
            .and_then(|re| re.captures(&stdout))
            .and_then(|c| c.get(1))
            .map(|m| m.as_str().trim().to_string())
    };

    let detected_alias = capture(r"(?m)^Alias name:\s*(.+)$")
        .or_else(|| req.key_alias.clone())
        .unwrap_or_default();
    let store_type =
        capture(r"(?m)^Keystore type:\s*(.+)$").unwrap_or_else(|| "JKS".to_string());
    let sha1 = capture(r"(?m)^\s*SHA1:\s*([0-9A-Fa-f:]+)");
    let sha256 = capture(r"(?m)^\s*SHA256:\s*([0-9A-Fa-f:]+)");
    let md5 = capture(r"(?m)^\s*MD5:\s*([0-9A-Fa-f:]+)");
    let key_hash = sha1.as_deref().and_then(compute_key_hash_from_sha1);
    let owner = capture(r"(?m)^Owner:\s*(.+)$");

    let (valid_from, valid_until) = Regex::new(r"(?m)^Valid from:\s*(.+?)\s+until:\s*(.+)$")
        .ok()
        .and_then(|re| re.captures(&stdout))
        .map(|c| {
            (
                c.get(1).map(|m| m.as_str().trim().to_string()),
                c.get(2).map(|m| m.as_str().trim().to_string()),
            )
        })
        .unwrap_or((None, None));

    Ok(JksInfoResult {
        file_path: req.file_path.trim().to_string(),
        key_alias: detected_alias,
        store_type,
        sha1,
        sha256,
        md5,
        key_hash,
        owner,
        valid_from,
        valid_until,
        raw_output: stdout,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::env_detector::detect_environment;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn generates_and_inspects_real_jks_with_overwrite_guard() {
        let env = detect_environment(None, None, None, None, None);
        let keytool = env
            .keytool_path
            .expect("local JDK keytool should be detected");

        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let jks_path = std::env::temp_dir().join(format!("android_packer_test_{}.jks", nonce));

        let req = JksGenerateRequest {
            output_path: jks_path.to_string_lossy().to_string(),
            store_password: "testpassword123".to_string(),
            key_alias: "releaseKey".to_string(),
            key_password: "testpassword123".to_string(),
            validity_years: 25,
            key_alg: "RSA".to_string(),
            key_size: 2048,
            store_type: "JKS".to_string(),
            cn: "Android Packer Test".to_string(),
            ou: "Mobile".to_string(),
            o: "Example, Inc.".to_string(),
            l: "Shanghai".to_string(),
            st: "Shanghai".to_string(),
            c: "CN".to_string(),
            overwrite: false,
        };

        let info = generate_jks(&req, &keytool).expect("should generate JKS");
        assert!(jks_path.is_file());
        assert_eq!(info.key_alias.to_lowercase(), "releasekey");
        assert!(info.sha1.is_some(), "SHA1 should be parsed");
        assert!(info.sha256.is_some(), "SHA256 should be parsed");
        assert!(
            info.key_hash.as_ref().is_some_and(|h| h.len() == 28 && h.ends_with('=')),
            "Key Hash should be 28-char Base64 of SHA1"
        );

        // Overwrite guard must block second generation when overwrite=false
        let dup_err = generate_jks(&req, &keytool);
        assert!(dup_err.is_err());

        let _ = fs::remove_file(&jks_path);
    }
}
