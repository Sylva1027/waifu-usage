//! One-shot fallback for inventories without journal coverage. This is
//! deliberately separate from the proof and archive-lock protocol.
use serde::Serialize;
use std::fmt::Write;
use std::fs::{self, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom};
use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
use std::thread;
use std::time::UNIX_EPOCH;
use windows_sys::Win32::Security::Cryptography::{BCRYPT_SHA256_ALG_HANDLE, BCryptHash};
use windows_sys::Win32::Storage::FileSystem::{
    FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_OPEN_REPARSE_POINT,
};

const MAX_INPUT: usize = 1024 * 1024;
const MAX_FILES: usize = 4096;
const WINDOW: usize = 64 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Observation<'a> {
    path: &'a str,
    size: u64,
    mtime_ns: String,
    digest: String,
}

fn sha256(bytes: &[u8]) -> Option<String> {
    let mut output = [0u8; 32];
    // SAFETY: the pseudo-handle is SHA-256, without a key. Both buffers are
    // valid for their specified lengths throughout the synchronous call.
    let status = unsafe {
        BCryptHash(
            BCRYPT_SHA256_ALG_HANDLE,
            std::ptr::null(),
            0,
            bytes.as_ptr(),
            bytes.len().try_into().ok()?,
            output.as_mut_ptr(),
            output.len() as u32,
        )
    };
    if status != 0 {
        return None;
    }
    let mut digest = String::with_capacity(64);
    for byte in output {
        write!(digest, "{byte:02x}").ok()?;
    }
    Some(digest)
}

fn observe<'a>(path: &'a str, buf: &mut [u8]) -> Option<Observation<'a>> {
    if !(path.ends_with(".jsonl") || path.ends_with(".jsonl.zst"))
        || crate::usn::validate_archive_path(path).is_err()
    {
        return None;
    }
    let mut file = OpenOptions::new()
        .read(true)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)
        .ok()?;
    let meta = file.metadata().ok()?;
    if !meta.is_file() || meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return None;
    }
    // The ordinary JS fingerprint also accounts for nonempty sidecars.
    match fs::metadata(format!("{path}-wal")) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        _ => return None,
    }
    let size = meta.len();
    let mtime_ns = meta
        .modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .ok()?
        .as_nanos()
        .to_string();
    let head = size.min(WINDOW as u64) as usize;
    file.read_exact(&mut buf[..head]).ok()?;
    let used = if size <= WINDOW as u64 {
        head
    } else {
        if size < (WINDOW * 2) as u64 {
            // The overlap is part of the original hash twice.
            let end = size as usize;
            file.read_exact(&mut buf[head..end]).ok()?;
            buf.copy_within(end - head..end, head);
        } else {
            file.seek(SeekFrom::Start(size - WINDOW as u64)).ok()?;
            file.read_exact(&mut buf[head..2 * head]).ok()?;
        }
        2 * head
    };
    let after = file.metadata().ok()?;
    if after.len() != size || after.last_write_time() != meta.last_write_time() {
        return None;
    }
    Some(Observation {
        path,
        size,
        mtime_ns,
        digest: sha256(&buf[..used])?,
    })
}

pub fn run() -> io::Result<()> {
    let mut input = Vec::new();
    io::stdin()
        .lock()
        .take((MAX_INPUT + 1) as u64)
        .read_to_end(&mut input)?;
    if input.len() > MAX_INPUT {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let paths: Vec<String> = serde_json::from_slice(&input)?;
    if paths.is_empty() || paths.len() > MAX_FILES {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let workers = thread::available_parallelism().map_or(1, |n| n.get().min(12));
    let chunk = paths.len().div_ceil(workers);
    let mut rows: Vec<_> = paths.iter().map(|_| None).collect();
    thread::scope(|scope| {
        for (files, result) in paths.chunks(chunk).zip(rows.chunks_mut(chunk)) {
            // Leave the corresponding entries unavailable if resources are tight.
            let _ = thread::Builder::new().spawn_scoped(scope, move || {
                let mut buf = vec![0u8; WINDOW * 2];
                for (path, slot) in files.iter().zip(result.iter_mut()) {
                    *slot = observe(path, &mut buf);
                }
            });
        }
    });
    serde_json::to_writer(io::stdout().lock(), &rows)?;
    Ok(())
}
