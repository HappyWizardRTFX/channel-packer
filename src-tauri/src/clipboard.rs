use crate::image_io::{self, ImageData};
use anyhow::{bail, Context, Result};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{ErrorKind, Read, Write};
use std::path::{Path, PathBuf};

const MAX_CLIPBOARD_BYTES: usize = 256 * 1024 * 1024;

pub fn check_size(length: usize) -> Result<()> {
    if length == 0 || length > MAX_CLIPBOARD_BYTES {
        bail!("Clipboard images must contain image data and be at most 256 MiB.");
    }
    Ok(())
}

fn same_bytes(path: &Path, bytes: &[u8]) -> Result<bool> {
    let mut existing = File::open(path)?;
    if existing.metadata()?.len() != bytes.len() as u64 {
        return Ok(false);
    }
    let mut buffer = [0; 16384];
    for chunk in bytes.chunks(buffer.len()) {
        existing.read_exact(&mut buffer[..chunk.len()])?;
        if &buffer[..chunk.len()] != chunk {
            return Ok(false);
        }
    }
    Ok(true)
}

pub fn store_image(folder: &Path, bytes: &[u8], extension_hint: &str) -> Result<(PathBuf, ImageData)> {
    check_size(bytes.len())?;
    let extension = match image::guess_format(bytes) {
        Ok(format) => format.extensions_str()[0],
        Err(_) if !extension_hint.is_empty() && extension_hint.len() <= 10
            && extension_hint.bytes().all(|c| c.is_ascii_alphanumeric())
            && image_io::supported(Path::new(&format!("image.{extension_hint}"))) => extension_hint,
        _ => bail!("The clipboard has no recognized image data."),
    };
    fs::create_dir_all(folder)
        .with_context(|| format!("Cannot create the clipboard image folder {}", folder.display()))?;
    let mut staged = tempfile::Builder::new()
        .prefix(".paste-").suffix(&format!(".{extension}")).tempfile_in(folder)?;
    staged.write_all(bytes)?;
    staged.flush()?;
    // Use the ordinary importer and its pixel limits before publishing the source.
    let image = image_io::decode(staged.path()).context("Cannot read the pasted image")?;
    staged.as_file().sync_all()?;

    let digest = Sha256::digest(bytes);
    let prefix = format!("Pasted-{:016x}", u64::from_be_bytes(digest[..8].try_into()?));
    for index in 1_u64.. {
        let name = if index == 1 { prefix.clone() } else { format!("{prefix}-{index}") };
        let path = folder.join(format!("{name}.{extension}"));
        match staged.persist_noclobber(&path) {
            Ok(_) => return Ok((path, image)),
            Err(err) if err.error.kind() == ErrorKind::AlreadyExists => {
                if same_bytes(&path, bytes)? {
                    return Ok((path, image));
                }
                // A user may have edited a previous paste in the Pictures folder.
                staged = err.file;
            }
            Err(err) => return Err(err.error).context("Cannot save the pasted image"),
        }
    }
    bail!("Cannot find a free clipboard image name")
}
