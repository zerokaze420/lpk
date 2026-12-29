use std::io::{Cursor, Write};
use std::sync::Mutex;
use zip::{write::FileOptions, CompressionMethod, ZipWriter};

static RESULT: Mutex<(Vec<u8>, bool)> = Mutex::new((Vec::new(), false));
const MAX_INPUT: usize = 512 * 1024 * 1024;

#[no_mangle]
pub extern "C" fn allocate(len: usize) -> *mut u8 {
    if len == 0 || len > MAX_INPUT { return std::ptr::null_mut(); }
    let mut buf = Vec::<u8>::with_capacity(len);
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

#[no_mangle]
pub unsafe extern "C" fn deallocate(ptr: *mut u8, len: usize) {
    if !ptr.is_null() && len <= MAX_INPUT { drop(Vec::from_raw_parts(ptr, 0, len)); }
}

#[no_mangle]
pub unsafe extern "C" fn build(ptr: *mut u8, len: usize) -> i32 {
    let result = if ptr.is_null() || len > MAX_INPUT { Err("输入过大或内存分配失败".to_string()) }
        else { pack(&std::slice::from_raw_parts(ptr, len)) };
    let mut slot = RESULT.lock().unwrap();
    match result {
        Ok(bytes) => { *slot = (bytes, false); 0 }
        Err(message) => { *slot = (message.into_bytes(), true); 1 }
    }
}

#[no_mangle]
pub extern "C" fn result_ptr() -> *const u8 { RESULT.lock().unwrap().0.as_ptr() }
#[no_mangle]
pub extern "C" fn result_len() -> usize { RESULT.lock().unwrap().0.len() }
#[no_mangle]
pub extern "C" fn result_error() -> i32 { RESULT.lock().unwrap().1 as i32 }
#[no_mangle]
pub extern "C" fn free_result() { *RESULT.lock().unwrap() = (Vec::new(), false); }

struct Reader<'a> { data: &'a [u8], pos: usize }
impl<'a> Reader<'a> {
    fn take(&mut self, len: usize) -> Result<&'a [u8], String> {
        let end = self.pos.checked_add(len).ok_or("长度溢出")?;
        if end > self.data.len() { return Err("输入数据不完整".into()); }
        let value = &self.data[self.pos..end]; self.pos = end; Ok(value)
    }
    fn u32(&mut self) -> Result<usize, String> {
        let bytes: [u8; 4] = self.take(4)?.try_into().unwrap();
        Ok(u32::from_le_bytes(bytes) as usize)
    }
    fn bytes(&mut self) -> Result<&'a [u8], String> { let len = self.u32()?; self.take(len) }
    fn text(&mut self) -> Result<&'a str, String> {
        std::str::from_utf8(self.bytes()?).map_err(|_| "文本必须是 UTF-8".into())
    }
}

fn scalar<'a>(yaml: &'a str, key: &str) -> Option<&'a str> {
    yaml.lines().find_map(|line| {
        if line.starts_with(' ') || line.starts_with('\t') || line.starts_with('#') { return None; }
        let (name, value) = line.split_once(':')?;
        if name != key { return None; }
        let value = value.split(" #").next()?.trim().trim_matches(['\'', '"']);
        if value.is_empty() { None } else { Some(value) }
    })
}

fn validate(package: &str, manifest: &str, icon: &[u8], files: &[(&str, &[u8])]) -> Result<(), String> {
    let metadata = if package.is_empty() { manifest } else { package };
    let id = scalar(metadata, "package").ok_or("缺少顶层 package")?;
    if !id.split('.').all(|part| {
        let mut chars = part.chars();
        matches!(chars.next(), Some('a'..='z')) && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
    }) { return Err("package ID 格式无效".into()); }
    let version = scalar(metadata, "version").ok_or("缺少顶层 version")?;
    if !version.chars().all(|c| c.is_ascii_alphanumeric() || ".+-_".contains(c)) { return Err("version 格式无效".into()); }
    if !manifest.contains("application:") || !manifest.contains("subdomain:") { return Err("manifest.yml 缺少 application.subdomain".into()); }
    if manifest.contains("embed:") { return Err("本工具只支持远程镜像引用，不能使用 embed:".into()); }
    if !icon.is_empty() && (icon.len() < 8 || icon[..8] != [137,80,78,71,13,10,26,10]) { return Err("图标必须为 PNG".into()); }
    if icon.len() > 200_000 { return Err("图标应小于 200 KB".into()); }
    for (path, _) in files { safe_path(path)?; }
    Ok(())
}

fn safe_path(path: &str) -> Result<(), String> {
    if path.is_empty() || path.starts_with('/') || path.contains('\\') || path.split('/').any(|p| p.is_empty() || p == "." || p == "..") {
        return Err(format!("不安全的文件路径: {path}"));
    }
    Ok(())
}

fn octal(dst: &mut [u8], value: usize) -> Result<(), String> {
    let digits = format!("{:o}", value);
    if digits.len() + 1 > dst.len() { return Err("tar 字段数值过大".into()); }
    dst.fill(b'0');
    let start = dst.len() - 1 - digits.len();
    dst[start..start + digits.len()].copy_from_slice(digits.as_bytes());
    dst[dst.len() - 1] = 0;
    Ok(())
}

fn name_parts(path: &str) -> Result<(&str, &str), String> {
    if path.as_bytes().len() <= 100 { return Ok(("", path)); }
    for (index, _) in path.match_indices('/').rev() {
        let (prefix, tail) = path.split_at(index);
        let name = &tail[1..];
        if prefix.len() <= 155 && name.len() <= 100 { return Ok((prefix, name)); }
    }
    Err(format!("tar 路径过长: {path}"))
}

fn append(out: &mut Vec<u8>, path: &str, data: &[u8], directory: bool) -> Result<(), String> {
    let (prefix, name) = name_parts(path)?;
    let mut header = [0u8; 512];
    header[..name.len()].copy_from_slice(name.as_bytes());
    header[345..345 + prefix.len()].copy_from_slice(prefix.as_bytes());
    octal(&mut header[100..108], if directory { 0o755 } else { 0o644 })?;
    octal(&mut header[108..116], 0)?;
    octal(&mut header[116..124], 0)?;
    octal(&mut header[124..136], if directory { 0 } else { data.len() })?;
    octal(&mut header[136..148], 0)?;
    header[148..156].fill(b' ');
    header[156] = if directory { b'5' } else { b'0' };
    header[257..263].copy_from_slice(b"ustar\0");
    header[263..265].copy_from_slice(b"00");
    let checksum: usize = header.iter().map(|v| *v as usize).sum();
    octal(&mut header[148..156], checksum)?;
    out.extend_from_slice(&header);
    if !directory {
        out.extend_from_slice(data);
        out.resize(out.len() + (512 - data.len() % 512) % 512, 0);
    }
    Ok(())
}

fn finish(out: &mut Vec<u8>) { out.resize(out.len() + 1024, 0); }

pub fn pack(data: &[u8]) -> Result<Vec<u8>, String> {
    let mut reader = Reader { data, pos: 0 };
    let package = reader.text()?;
    let manifest = reader.text()?;
    let icon = reader.bytes()?;
    let count = reader.u32()?;
    if count > 100_000 { return Err("文件数量过多".into()); }
    let mut files = Vec::with_capacity(count);
    for _ in 0..count { files.push((reader.text()?, reader.bytes()?)); }
    let extra_count = if reader.pos < data.len() { reader.u32()? } else { 0 };
    if extra_count > 2 { return Err("额外文件数量过多".into()); }
    let mut extras = Vec::with_capacity(extra_count);
    for _ in 0..extra_count {
        let name = reader.text()?;
        if name != "deploy_params.yml" && name != "compose.override.yml" { return Err(format!("不支持的根目录文件: {name}")); }
        if extras.iter().any(|(existing, _)| *existing == name) { return Err(format!("重复的根目录文件: {name}")); }
        extras.push((name, reader.bytes()?));
    }
    if reader.pos != data.len() { return Err("输入含多余数据".into()); }
    validate(package, manifest, icon, &files)?;
    // An empty package field represents a V1 project with inline metadata.
    let mut entries = Vec::new();
    if !package.is_empty() { entries.push(("package.yml", package.as_bytes())); }
    entries.push(("manifest.yml", manifest.as_bytes()));
    if !icon.is_empty() { entries.push(("icon.png", icon)); }
    entries.extend(extras);
    let mut content = Vec::new();
    if !files.is_empty() {
        append(&mut content, "./", &[], true)?;
        let mut dirs = std::collections::BTreeSet::new();
        for (path, _) in &files {
            let mut current = String::new();
            for part in path.split('/').take(path.split('/').count() - 1) {
                current.push_str(part); current.push('/'); dirs.insert(current.clone());
            }
        }
        for dir in dirs { append(&mut content, &format!("./{dir}"), &[], true)?; }
        let mut sorted = files;
        sorted.sort_by_key(|(path, _)| *path);
        for (path, bytes) in sorted { append(&mut content, &format!("./{path}"), bytes, false)?; }
        finish(&mut content);
        entries.push(("content.tar", &content));
    }
    if package.is_empty() {
        return pack_v1(entries).map_err(|err| format!("V1 ZIP 打包失败: {err}"));
    }
    let mut outer = Vec::new();
    for (name, bytes) in entries {
        append(&mut outer, name, bytes, false)?;
    }
    finish(&mut outer);
    Ok(outer)
}

fn pack_v1(mut entries: Vec<(&str, &[u8])>) -> zip::result::ZipResult<Vec<u8>> {
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    let options = FileOptions::default().compression_method(CompressionMethod::Deflated);
    entries.sort_unstable_by_key(|entry| entry.0);
    for (name, bytes) in entries {
        writer.start_file(name, options)?;
        writer.write_all(bytes)?;
    }
    Ok(writer.finish()?.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn input(files: &[(&str, &[u8])], extras: &[(&str, &[u8])]) -> Vec<u8> {
        project_input(b"package: cloud.lazycat.app.demo\nversion: 1.0.0\n", b"application:\n  subdomain: demo\n", files, extras)
    }
    fn project_input(package: &[u8], manifest: &[u8], files: &[(&str, &[u8])], extras: &[(&str, &[u8])]) -> Vec<u8> {
        let mut out = Vec::new();
        for value in [package, manifest, b""] {
            out.extend_from_slice(&(value.len() as u32).to_le_bytes()); out.extend_from_slice(value);
        }
        out.extend_from_slice(&(files.len() as u32).to_le_bytes());
        for (path, bytes) in files { for value in [path.as_bytes(), *bytes] { out.extend_from_slice(&(value.len() as u32).to_le_bytes()); out.extend_from_slice(value); } }
        out.extend_from_slice(&(extras.len() as u32).to_le_bytes());
        for (path, bytes) in extras { for value in [path.as_bytes(), *bytes] { out.extend_from_slice(&(value.len() as u32).to_le_bytes()); out.extend_from_slice(value); } }
        out
    }
    #[test]
    fn v1_preserves_extras_without_content() {
        use std::io::Read;
        let manifest = b"package: cloud.demo\nversion: 1.0.0\napplication:\n  subdomain: demo\n";
        let extras = [("deploy_params.yml", b"params: []".as_slice()),
                      ("compose.override.yml", b"services: {}".as_slice())];
        let data = project_input(b"", manifest, &[], &extras);
        let mut archive = zip::ZipArchive::new(Cursor::new(pack(&data).unwrap())).unwrap();
        assert_eq!(archive.len(), 3);
        for (name, expected) in extras {
            let mut bytes = Vec::new();
            archive.by_name(name).unwrap().read_to_end(&mut bytes).unwrap();
            assert_eq!(bytes, expected);
        }
    }
    #[test] fn v2_contains_nested_tar() {
        let bytes = pack(&input(&[("dist/index.html", b"hello")], &[])).unwrap();
        assert!(bytes.windows(11).any(|w| w == b"content.tar"));
        assert!(bytes.windows(17).any(|w| w == b"./dist/index.html"));
        assert_eq!(bytes.len() % 512, 0);
    }
    #[test] fn includes_compose_override() {
        let compose = b"services:\n  demo:\n    cap_add:\n      - NET_ADMIN\n";
        let bytes = pack(&input(&[], &[("compose.override.yml", compose)])).unwrap();
        assert!(bytes.windows(20).any(|w| w == b"compose.override.yml"));
        assert!(bytes.windows(9).any(|w| w == b"NET_ADMIN"));
    }
    #[test] fn rejects_unknown_extra() { assert!(pack(&input(&[], &[("evil.yml", b"x")])).is_err()); }
    #[test] fn rejects_traversal() { assert!(pack(&input(&[("../bad", b"x")], &[])).is_err()); }
}
