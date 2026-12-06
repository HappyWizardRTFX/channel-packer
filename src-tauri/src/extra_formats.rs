use super::{count, from_samples, make_info, ImageData};
use anyhow::{bail, Context, Result};
use std::io::{BufRead, BufReader, Read};
use std::path::Path;
use std::sync::{Arc, LazyLock};

pub fn decode_svg(path: &Path) -> Result<ImageData> {
    use resvg::{tiny_skia, usvg};
    const SVG_LIMIT: u64 = 16 * 1024 * 1024;
    static FONTS: LazyLock<Arc<usvg::fontdb::Database>> = LazyLock::new(|| {
        let mut database = usvg::fontdb::Database::new();
        database.load_system_fonts();
        Arc::new(database)
    });
    let mut reader = BufReader::new(std::fs::File::open(path)?);
    let compressed = reader.fill_buf()?.starts_with(&[0x1f, 0x8b]);
    let mut bytes = Vec::new();
    if compressed {
        flate2::read::GzDecoder::new(reader)
            .take(SVG_LIMIT + 1)
            .read_to_end(&mut bytes)?;
    } else {
        reader.take(SVG_LIMIT + 1).read_to_end(&mut bytes)?;
    }
    if bytes.len() as u64 > SVG_LIMIT || bytes.starts_with(&[0x1f, 0x8b]) {
        bail!("SVG source exceeds 16 MiB or contains nested compression");
    }
    let resolve_data = usvg::ImageHrefResolver::default_data_resolver();
    let options = usvg::Options {
        fontdb: Arc::clone(&FONTS),
        image_href_resolver: usvg::ImageHrefResolver {
            resolve_string: Box::new(|_, _| None),
            resolve_data: Box::new(move |_, data, options| {
                let mime = if data.starts_with(b"\x89PNG\r\n\x1a\n") {
                    "image/png"
                } else if data.starts_with(&[0xff, 0xd8, 0xff]) {
                    "image/jpeg"
                } else if data.starts_with(b"GIF8") {
                    "image/gif"
                } else if data.starts_with(b"RIFF") && data.get(8..12) == Some(b"WEBP") {
                    "image/webp"
                } else {
                    return None;
                };
                let raster = image::ImageReader::new(std::io::Cursor::new(data.as_slice()))
                    .with_guessed_format()
                    .ok()?
                    .into_decoder()
                    .ok()?;
                count(image::ImageDecoder::dimensions(&raster)).ok()?;
                drop(raster);
                resolve_data(mime, data, options)
            }),
        },
        ..usvg::Options::default()
    };
    let tree = usvg::Tree::from_data(&bytes, &options).context("Cannot parse SVG")?;
    let size = tree.size().to_int_size();
    let extent = (size.width(), size.height());
    count(extent)?;
    let mut pixmap =
        tiny_skia::Pixmap::new(extent.0, extent.1).context("Cannot allocate SVG raster")?;
    resvg::render(
        &tree,
        tiny_skia::Transform::identity(),
        &mut pixmap.as_mut(),
    );
    let info = make_info(extent, 8, "SVG", false, true);
    from_samples(info, 4, Some(3), true, |i| {
        f32::from(pixmap.data()[i]) / 255.0
    })
}

#[cfg(windows)]
pub fn decode_system(path: &Path) -> Result<ImageData> {
    use std::{os::windows::ffi::OsStrExt, ptr};
    use windows::core::PCWSTR;
    use windows::Win32::{
        Foundation::{GENERIC_READ, RPC_E_CHANGED_MODE},
        Graphics::Imaging::{
            CLSID_WICImagingFactory, GUID_WICPixelFormat32bppRGBA, IWICImagingFactory, IWICPalette,
            WICBitmapDitherTypeNone, WICBitmapPaletteTypeCustom, WICDecodeMetadataCacheOnDemand,
        },
        System::Com::{
            CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
            COINIT_MULTITHREADED,
        },
    };

    struct Apartment(bool);
    impl Drop for Apartment {
        fn drop(&mut self) {
            if self.0 {
                // Release the COM initialization owned by this decoder call.
                unsafe { CoUninitialize() };
            }
        }
    }
    // WIC expects a terminated UTF-16 filename and a COM apartment on this thread.
    let mut filename: Vec<u16> = path.as_os_str().encode_wide().collect();
    if filename.contains(&0) {
        bail!("Invalid image filename");
    }
    filename.push(0);
    // WIC owns its COM interfaces. The Rust buffer is live and sized for the
    // requested RGBA pixels when CopyPixels writes to it.
    unsafe {
        let status = CoInitializeEx(None, COINIT_MULTITHREADED);
        if status != RPC_E_CHANGED_MODE {
            status.ok()?;
        }
        let _apartment = Apartment(status.is_ok());
        let factory: IWICImagingFactory =
            CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER)?;
        let decoder = factory
            .CreateDecoderFromFilename(
                PCWSTR(filename.as_ptr()),
                None,
                GENERIC_READ,
                WICDecodeMetadataCacheOnDemand,
            )
            .context(
                "Windows could not open this image. The appropriate image codec may be missing",
            )?;
        let frame = decoder.GetFrame(0)?;
        let (mut width, mut height) = (0, 0);
        frame.GetSize(&mut width, &mut height)?;
        let pixels = count((width, height))?;
        let converter = factory.CreateFormatConverter()?;
        converter.Initialize(
            &frame,
            &GUID_WICPixelFormat32bppRGBA,
            WICBitmapDitherTypeNone,
            None::<&IWICPalette>,
            0.0,
            WICBitmapPaletteTypeCustom,
        )?;
        let mut rgba = Vec::new();
        rgba.try_reserve_exact(pixels * 4)
            .context("Not enough memory to decode the image")?;
        rgba.resize(pixels * 4, 0);
        converter.CopyPixels(ptr::null(), width * 4, &mut rgba)?;
        let label = super::extension(path).to_ascii_uppercase();
        let info = make_info((width, height), 8, &label, false, true);
        from_samples(info, 4, Some(3), false, |i| f32::from(rgba[i]) / 255.0)
    }
}

#[cfg(not(windows))]
pub fn decode_system(_path: &Path) -> Result<ImageData> {
    bail!("This format requires a Windows image codec")
}
