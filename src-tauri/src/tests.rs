use crate::{
    image_io::{self, ImageData, Plane},
    pack,
    project::*,
};
use std::io::Cursor;
use std::path::Path;
use std::sync::Arc;

fn fill(value: f32) -> Input {
    Input {
        fill: value,
        source: None,
        invert: false,
    }
}
fn wire(id: &str, channel: Socket) -> Input {
    Input {
        source: Some(Source {
            node_id: id.into(),
            channel,
        }),
        ..fill(0.0)
    }
}
fn pos() -> Position {
    Position { x: 0.0, y: 0.0 }
}
fn settings() -> ExportSettings {
    ExportSettings {
        format: Format::Png,
        size: Size::Original(OriginalSize::Source),
        bit_depth: 8,
        jpg_quality: 95,
        straight_alpha: true,
        save_dir: String::new(),
        also_copy: false,
        copy_dir: String::new(),
    }
}
fn output() -> Output {
    Output {
        id: "output".into(),
        kind: OutputKind::Output,
        name: "Packed".into(),
        position: pos(),
        inputs: OutputInputs {
            r: fill(0.25),
            g: fill(0.5),
            b: fill(1.0),
            a: fill(0.5),
        },
        export: settings(),
    }
}
fn info(width: u32, height: u32, layout: Layout) -> Info {
    Info {
        width,
        height,
        layout,
        bit_depth: 8,
        format: "PNG".into(),
    }
}
fn image(id: &str, width: u32, height: u32) -> Node {
    Node::Image {
        id: id.into(),
        path: id.into(),
        position: pos(),
        info: info(width, height, Layout::RGBA),
    }
}
fn project(nodes: Vec<Node>, output: Output) -> Project {
    Project {
        version: 1,
        nodes,
        outputs: vec![output],
        view: View {
            zoom: 1.0,
            x: 0.0,
            y: 0.0,
        },
        library: vec![],
    }
}
fn rendered(project: &Project) -> pack::Packed {
    pack::pack(project, &project.outputs[0], |name| {
        let (w, h) = match name {
            "wide" => (4, 2),
            "small" => (2, 2),
            _ => (1, 1),
        };
        let mut planes = [
            Plane::Constant(0.125),
            Plane::Constant(0.5),
            Plane::Constant(0.75),
            Plane::Constant(0.25),
        ];
        if name == "small" {
            planes[0] = Plane::samples(vec![0.4; 4]);
        }
        Ok(Arc::new(ImageData {
            info: info(w, h, Layout::RGBA),
            planes,
        }))
    })
    .unwrap()
}

fn uv_node(id: &str, from: &str, channel: Socket, settings: UvSettings) -> Node {
    Node::Uv {
        id: id.into(),
        position: pos(),
        inputs: TextureInputs {
            texture: wire(from, channel),
        },
        settings,
    }
}

fn pack_test_image(
    project: &Project,
    extent: image_io::Extent,
    planes: [Plane; 4],
) -> pack::Packed {
    let image = Arc::new(ImageData {
        info: info(extent.0, extent.1, Layout::RGBA),
        planes,
    });
    pack::pack(project, &project.outputs[0], |_| Ok(image.clone())).unwrap()
}

#[test]
fn uv_scale_centers_rgba_and_clears_or_repeats_the_border() {
    for clamp in [true, false] {
        let scale = uv_node(
            "scale",
            "source",
            Socket::RGBA,
            UvSettings::Transform(Transform {
                percent: 50.0,
                clamp,
                ..Transform::default()
            }),
        );
        let mut output = output();
        output.inputs = OutputInputs {
            r: wire("scale", Socket::R),
            g: wire("scale", Socket::G),
            b: wire("scale", Socket::B),
            a: wire("scale", Socket::A),
        };
        let project = project(vec![scale, image("source", 5, 3)], output);
        let color = [-0.25, 0.4, 1.5, 0.5];
        let packed = pack_test_image(&project, (5, 3), color.map(Plane::Constant));
        assert_eq!(packed.extent, (5, 3));
        assert_eq!(packed.pixels[7], color);
        assert_eq!(packed.pixels[0], if clamp { [0.0; 4] } else { color });
        assert_eq!(packed.pixels[14], if clamp { [0.0; 4] } else { color });
    }
}

fn posterize_node(id: &str, from: &str, channel: Socket, levels: u8) -> Node {
    Node::Posterize {
        id: id.into(),
        position: pos(),
        inputs: TextureInputs {
            texture: wire(from, channel),
        },
        levels,
    }
}

fn inverted_graph(input: Socket, invert_alpha: bool) -> Project {
    let mut output = output();
    output.inputs = OutputInputs {
        r: wire("result", Socket::R), g: wire("result", Socket::G),
        b: wire("result", Socket::B), a: wire("result", Socket::A),
    };
    project(vec![
        uv_node("result", "invert", Socket::RGBA, UvSettings::Transform(Transform::default())),
        Node::OneMinus {
            id: "invert".into(), position: pos(), invert_alpha,
            inputs: TextureInputs { texture: wire("source", input) },
        },
        image("source", 2, 1),
    ], output)
}

#[test]
fn one_minus_preserves_hdr_and_handles_color_and_scalar_alpha_through_transform() {
    let planes = [
        Plane::samples(vec![0.25, 1.0]), Plane::samples(vec![1.25, 0.0]),
        Plane::samples(vec![-0.5, 0.5]), Plane::samples(vec![1.0, 0.25]),
    ];
    for (socket, invert_alpha, expected) in [
        (Socket::RGBA, false, [[0.75, -0.25, 1.5, 1.0], [0.0, 1.0, 0.5, 0.25]]),
        (Socket::RGBA, true, [[0.75, -0.25, 1.5, 0.0], [0.0, 1.0, 0.5, 0.75]]),
        (Socket::RGB, true, [[0.75, -0.25, 1.5, 1.0], [0.0, 1.0, 0.5, 1.0]]),
        (Socket::A, false, [[0.0; 4], [0.75; 4]]),
        (Socket::G, true, [[-0.25; 4], [1.0; 4]]),
    ] {
        let graph = inverted_graph(socket, invert_alpha);
        let reopened: Project = serde_json::from_slice(&serde_json::to_vec(&graph).unwrap()).unwrap();
        assert_eq!(pack_test_image(&reopened, (2, 1), planes.clone()).pixels, expected);
    }
    let mut graph = inverted_graph(Socket::RGBA, false);
    if let Node::OneMinus { inputs, .. } = &mut graph.nodes[1] {
        inputs.texture = wire("result", Socket::RGBA);
    }
    assert!(graph.ordered_nodes().is_err());
    if let Node::OneMinus { inputs, .. } = &mut graph.nodes[1] {
        inputs.texture = fill(0.0);
    }
    assert_eq!(rendered(&graph).pixels[0], [0.0; 4]);
}

#[test]
fn pasted_texture_survives_reopen_and_exports_from_a_portable_copy() {
    use crate::{assets, clipboard, export};
    let root = tempfile::tempdir().unwrap();
    let folder = root.path().join("Clipboard");
    let colors = [[0.0, 1.0, 0.0, 0.0], [1.0, 0.0, 1.0, 0.5]];
    let bytes = image_io::encode(Format::Png, 8, 95, false, (2, 1), &colors).unwrap();
    let (path, data) = clipboard::store_image(&folder, &bytes, "jpg").unwrap();
    assert_eq!(path.extension().unwrap(), "png");
    let proxy = assets::image_proxy_bytes(&data, &path).unwrap();
    let header_end = 4 + u32::from_le_bytes(proxy[..4].try_into().unwrap()) as usize;
    let header: serde_json::Value = serde_json::from_slice(&proxy[4..header_end]).unwrap();
    assert_eq!(header["path"], path.to_str().unwrap());
    assert_eq!(&proxy[header_end..header_end + 8], &[0,255,0,0, 255,0,255,128]);
    let mut graph = inverted_graph(Socket::RGBA, false);
    if let Node::Image { path: input, .. } = &mut graph.nodes[2] {
        *input = path.to_string_lossy().into_owned();
        graph.library.push(input.clone());
    }
    graph.outputs[0].export.save_dir = root.path().to_string_lossy().into_owned();
    let saved = root.path().join("inverted.cpk");
    save(&saved, graph, false).unwrap();
    let original = load(&saved).unwrap();
    let expected = [255,0,255,0, 0,255,0,128];
    let export_pixels = |project: &Project| {
        let reports = export::run(&assets::ImageCache::default(), project, &["output".into()], &[]).unwrap();
        assert!(reports[0].error.is_none(), "{:?}", reports[0].error);
        image::open(&reports[0].path).unwrap().to_rgba8().into_raw()
    };
    assert_eq!(export_pixels(&original), expected);
    let portable = save_copy(root.path(), "Pasted", original).unwrap();
    std::fs::remove_file(path).unwrap();
    assert_eq!(export_pixels(&load(&portable).unwrap()), expected);
}

#[test]
fn concurrent_pastes_reuse_one_file_and_respect_edited_or_unreadable_sources() {
    use crate::clipboard;
    let root = tempfile::tempdir().unwrap();
    let folder = root.path();
    let bytes = image_io::encode(Format::Png, 8, 95, false, (1, 1), &[[0.25; 4]]).unwrap();
    let (first, second) = std::thread::scope(|scope| {
        let a = scope.spawn(|| clipboard::store_image(folder, &bytes, "").unwrap().0);
        let b = scope.spawn(|| clipboard::store_image(folder, &bytes, "").unwrap().0);
        (a.join().unwrap(), b.join().unwrap())
    });
    assert_eq!(first, second);
    assert_eq!(std::fs::read_dir(folder).unwrap().count(), 1);
    let edited = vec![42; bytes.len()];
    std::fs::write(&first, &edited).unwrap();
    let (alternate, _) = clipboard::store_image(folder, &bytes, "").unwrap();
    assert_ne!(alternate, first);
    assert_eq!(std::fs::read(&first).unwrap(), edited);
    assert_eq!(std::fs::read(&alternate).unwrap(), bytes);
    assert!(clipboard::store_image(folder, &bytes[..12], "png").is_err());
    assert!(clipboard::store_image(folder, b"not an image", "../png").is_err());
    assert!(clipboard::check_size(256 * 1024 * 1024 + 1).is_err());
    assert_eq!(std::fs::read_dir(folder).unwrap().count(), 2);
}

#[test]
fn posterize_uses_six_equal_bands_in_rgb_and_alpha_through_uv_nodes() {
    let source = [-1.0, 0.125, 0.25, 0.375, 0.5, 0.75, 0.875, 2.0];
    let expected = [0.0, 0.0, 0.2, 0.4, 0.6, 0.8, 1.0, 1.0];
    let pre = uv_node(
        "pre",
        "source",
        Socket::RGBA,
        UvSettings::Transform(Transform::default()),
    );
    let post = uv_node(
        "post",
        "poster",
        Socket::RGBA,
        UvSettings::Transform(Transform::default()),
    );
    let mut output = output();
    output.inputs.r = wire("post", Socket::R);
    output.inputs.a = wire("post", Socket::A);
    let mut graph = project(
        vec![
            post,
            posterize_node("poster", "pre", Socket::RGBA, 6),
            pre,
            image("source", 8, 1),
        ],
        output,
    );
    let result = pack_test_image(
        &graph,
        (8, 1),
        [
            Plane::samples(source.to_vec()),
            Plane::Constant(0.0),
            Plane::Constant(0.0),
            Plane::samples(source.into_iter().rev().collect()),
        ],
    );
    for (index, ([r, _, _, a], tone)) in result.pixels.into_iter().zip(expected).enumerate() {
        assert!((r - tone).abs() < 1e-6);
        assert!((a - expected[7 - index]).abs() < 1e-6);
    }
    if let Node::Posterize { levels, .. } = &mut graph.nodes[1] {
        *levels = 1;
    }
    assert!(graph.ordered_nodes().is_err());
}

#[test]
fn posterized_alpha_round_trips_as_six_exact_png_tones() {
    use crate::{assets::ImageCache, export};

    let folder = tempfile::tempdir().unwrap();
    let source_path = folder.path().join("alpha-ramp.png");
    image::RgbaImage::from_fn(256, 1, |x, _| image::Rgba([255, 255, 255, x as u8]))
        .save(&source_path)
        .unwrap();
    let mut output = output();
    output.inputs.a = wire("poster", Socket::A);
    output.export.save_dir = folder.path().to_string_lossy().into_owned();
    let graph = project(
        vec![
            posterize_node("poster", "ramp", Socket::A, 6),
            Node::Image {
                id: "ramp".into(),
                position: pos(),
                path: source_path.to_string_lossy().into_owned(),
                info: info(256, 1, Layout::RGBA),
            },
        ],
        output,
    );
    let path = folder.path().join("posterize.cpk");
    crate::project::save(&path, graph, true).unwrap();
    let loaded = crate::project::load(&path).unwrap();
    assert!(matches!(loaded.nodes[0], Node::Posterize { levels: 6, .. }));
    let ids = [loaded.outputs[0].id.clone()];
    let reports = export::run(&ImageCache::default(), &loaded, &ids, &[]).unwrap();
    assert!(reports[0].error.is_none(), "{:?}", reports[0].error);
    let png = image::open(folder.path().join("Packed.png"))
        .unwrap()
        .to_rgba8();
    let expected = [0, 51, 102, 153, 204, 255];
    let mut counts = [0; 6];
    for (index, pixel) in png.pixels().enumerate() {
        let band = (index * 6 / 255).min(5);
        assert_eq!(pixel[3], expected[band]);
        assert_eq!(pixel.0[..3], [64, 128, 255]);
        counts[band] += 1;
    }
    assert_eq!(counts, [43, 42, 43, 42, 43, 43]);
}

fn split_node(from: &str, channels: Vec<Socket>) -> Node {
    Node::Split {
        id: "split".into(),
        position: pos(),
        inputs: TextureInputs {
            texture: wire(from, Socket::RGBA),
        },
        channels,
    }
}

fn combine_node(channels: Vec<Socket>, inputs: OutputInputs) -> Node {
    Node::Combine {
        id: "combine".into(),
        position: pos(),
        channels,
        inputs,
    }
}

fn rgba_from(id: &str) -> OutputInputs {
    OutputInputs {
        r: wire(id, Socket::R),
        g: wire(id, Socket::G),
        b: wire(id, Socket::B),
        a: wire(id, Socket::A),
    }
}

#[test]
fn split_combine_and_offset_survive_project_save_and_export_exact_png_pixels() {
    use crate::{assets::ImageCache, export};

    let folder = tempfile::tempdir().unwrap();
    let source_path = folder.path().join("channels.png");
    let input = image::RgbaImage::from_fn(8, 4, |x, y| {
        let value = (x + 8 * y) as u8;
        image::Rgba([value * 3, 80, 90, 255 - value * 7])
    });
    input.save(&source_path).unwrap();
    let mut output = output();
    output.inputs = rgba_from("shift");
    output.export.save_dir = folder.path().join("exports").to_string_lossy().into_owned();
    let mut inverted = wire("split", Socket::A);
    inverted.invert = true;
    let combine = combine_node(
        vec![Socket::G, Socket::A],
        OutputInputs {
            r: fill(0.0),
            g: inverted,
            b: fill(0.0),
            a: wire("split", Socket::R),
        },
    );
    let shift = uv_node(
        "shift",
        "combine",
        Socket::RGBA,
        UvSettings::Transform(Transform {
            offset_x: 12.5,
            offset_y: -25.0,
            ..Transform::default()
        }),
    );
    let graph = project(
        vec![
            shift,
            combine,
            split_node("source", vec![Socket::R, Socket::A]),
            Node::Image {
                id: "source".into(),
                path: source_path.to_string_lossy().into_owned(),
                position: pos(),
                info: info(8, 4, Layout::RGBA),
            },
        ],
        output,
    );
    let path = folder.path().join("channels.cpk");
    crate::project::save(&path, graph, true).unwrap();
    let loaded = crate::project::load(&path).unwrap();
    let ids = [loaded.outputs[0].id.clone()];
    let reports = export::run(&ImageCache::default(), &loaded, &ids, &[]).unwrap();
    assert!(reports[0].error.is_none(), "{:?}", reports[0].error);
    let result = image::open(folder.path().join("exports/Packed.png"))
        .unwrap()
        .to_rgba8();
    assert_eq!(result.dimensions(), (8, 4));
    for (x, y, pixel) in result.enumerate_pixels() {
        let original = input.get_pixel((x + 7) % 8, (y + 1) % 4);
        assert_eq!(
            pixel.0,
            [0, 255 - original[3], 0, original[0]],
            "at ({x}, {y})"
        );
    }
}

#[test]
fn channel_masks_reject_hidden_connections_duplicate_channels_and_alpha_cycles() {
    for channels in [
        vec![],
        vec![Socket::R, Socket::R],
        vec![Socket::Value],
        vec![Socket::RGBA],
    ] {
        let invalid = project(
            vec![image("source", 1, 1), split_node("source", channels)],
            output(),
        );
        assert!(invalid.ordered_nodes().is_err());
    }
    let mut target = output();
    target.inputs.g = wire("split", Socket::G);
    let mut graph = project(
        vec![image("source", 1, 1), split_node("source", vec![Socket::R])],
        target,
    );
    assert!(graph.ordered_nodes().is_err());
    graph.outputs[0].inputs.g = wire("split", Socket::R);
    let inputs = OutputInputs {
        r: fill(0.0),
        g: fill(0.0),
        b: fill(0.0),
        a: wire("split", Socket::R),
    };
    graph
        .nodes
        .push(combine_node(vec![Socket::G], inputs.clone()));
    assert!(graph.ordered_nodes().is_err());
    graph.nodes[2] = combine_node(vec![Socket::A], inputs);
    assert!(graph.ordered_nodes().is_ok());
    graph.nodes[1] = split_node("combine", vec![Socket::R]);
    assert!(graph.ordered_nodes().is_err());
}

#[test]
fn unused_combine_lanes_do_not_require_files_or_change_output_size() {
    let mut target = output();
    target.inputs.a = wire("split", Socket::G);
    let graph = project(
        vec![
            split_node("uv", vec![Socket::G]),
            uv_node(
                "uv",
                "combine",
                Socket::RGBA,
                UvSettings::Transform(Transform::default()),
            ),
            combine_node(
                vec![Socket::R, Socket::G, Socket::A],
                OutputInputs {
                    r: wire("missing", Socket::B),
                    g: wire("source", Socket::A),
                    b: fill(0.0),
                    a: wire("missing", Socket::A),
                },
            ),
            image("missing", 4096, 4096),
            image("source", 3, 2),
        ],
        target,
    );
    let ordered = graph.ordered_nodes().unwrap();
    assert_eq!(
        pack::source_paths(&ordered, &graph.outputs[0]),
        vec!["source"]
    );
    let packed = pack::pack(&graph, &graph.outputs[0], |path| {
        assert_eq!(path, "source");
        Ok(Arc::new(ImageData {
            info: info(3, 2, Layout::RGBA),
            planes: [0.0, 1.0, 0.0, 1.5].map(Plane::Constant),
        }))
    })
    .unwrap();
    assert_eq!(packed.extent, (3, 2));
    assert_eq!(packed.pixels[5][3], 1.5);
}

#[test]
fn rgb_bundle_makes_opaque_alpha_through_split_and_transform_including_clip() {
    let mut target = output();
    target.inputs.a = wire("split", Socket::A);
    let mut graph = project(
        vec![
            split_node("shift", vec![Socket::A]),
            uv_node(
                "shift",
                "source",
                Socket::RGB,
                UvSettings::Transform(Transform {
                    offset_x: 50.0,
                    ..Transform::default()
                }),
            ),
            image("source", 4, 1),
        ],
        target,
    );
    let alpha = |graph: &Project| {
        pack_test_image(graph, (4, 1), [0.4, 0.3, 0.2, 0.1].map(Plane::Constant))
            .pixels
            .into_iter()
            .map(|pixel| pixel[3])
            .collect::<Vec<_>>()
    };
    assert_eq!(alpha(&graph), [1.0; 4]);
    if let Node::Uv {
        settings: UvSettings::Transform(edit),
        ..
    } = &mut graph.nodes[1]
    {
        edit.clamp = true;
    }
    assert_eq!(alpha(&graph), [0.0, 0.0, 1.0, 1.0]);
}

#[test]
fn legacy_scale_loads_as_transform_and_saves_the_same_result() {
    let mut output = output();
    output.inputs.a = wire("old-scale", Socket::A);
    let uv = uv_node(
        "old-scale",
        "source",
        Socket::RGBA,
        UvSettings::Transform(Transform::default()),
    );
    let initial = project(vec![uv, image("source", 5, 3)], output);
    let mut serialized = serde_json::to_value(&initial).unwrap();
    serialized["nodes"][0]["settings"] =
        serde_json::json!({ "op": "scale", "percent": 50, "clamp": false });
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("pre-transform.cpk");
    std::fs::write(&path, serde_json::to_vec(&serialized).unwrap()).unwrap();
    let loaded = crate::project::load(&path).unwrap();
    let Node::Uv {
        id,
        settings: UvSettings::Transform(settings),
        inputs,
        ..
    } = &loaded.nodes[0]
    else {
        panic!("legacy UV Scale should load as Transform");
    };
    assert_eq!(id, "old-scale");
    assert!(
        !settings.seamless,
        "legacy repeat must keep the original sampling"
    );
    assert_eq!(
        inputs.texture.source.as_ref().unwrap().channel,
        Socket::RGBA
    );
    assert_eq!(
        (
            settings.percent,
            settings.clamp,
            settings.rotation,
            settings.offset_x,
            settings.offset_y
        ),
        (50.0, false, 0.0, 0.0, 0.0)
    );
    let render =
        |graph: &Project| pack_test_image(graph, (5, 3), [0.0, 0.0, 0.0, 0.6].map(Plane::Constant));
    let before = render(&loaded);
    crate::project::save(&path, loaded, true).unwrap();
    let after_json: serde_json::Value =
        serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    assert_eq!(after_json["nodes"][0]["settings"]["op"], "transform");
    assert_eq!(
        render(&crate::project::load(&path).unwrap()).pixels,
        before.pixels
    );
}

#[test]
fn transform_rotates_in_pixel_space_then_offsets_and_applies_addressing() {
    let (width, height) = (7, 5);
    let mut source = vec![0.0; width * height];
    source[2 * width + 4] = 0.75;
    let render = |settings| {
        let uv = uv_node(
            "transform",
            "source",
            Socket::A,
            UvSettings::Transform(settings),
        );
        let mut output = output();
        output.inputs.a = wire("transform", Socket::A);
        let graph = project(
            vec![uv, image("source", width as u32, height as u32)],
            output,
        );
        pack_test_image(
            &graph,
            (width as u32, height as u32),
            [
                Plane::Constant(0.0),
                Plane::Constant(0.0),
                Plane::Constant(0.0),
                Plane::samples(source.clone()),
            ],
        )
        .pixels
    };
    let rotated = render(Transform {
        rotation: 90.0,
        offset_x: 100.0 / 7.0,
        offset_y: 20.0,
        ..Transform::default()
    });
    for (index, sample) in rotated.iter().enumerate() {
        let expected = if index == 4 * width + 4 { 0.75 } else { 0.0 };
        assert!(
            (sample[3] - expected).abs() < 1e-5,
            "index {index}: {}",
            sample[3]
        );
    }
    let clipped = render(Transform {
        offset_x: 100.0,
        clamp: true,
        ..Transform::default()
    });
    assert!(clipped.iter().all(|sample| sample[3] == 0.0));
    let tiled = render(Transform {
        offset_x: 100.0,
        ..Transform::default()
    });
    for (sample, expected) in tiled.iter().zip(source) {
        assert_eq!(sample[3], expected);
    }
}

#[test]
fn repeat_interpolates_across_both_seams_and_wraps_signed_offsets_exactly() {
    let source = Plane::samples(vec![0.0, 0.25, 0.5, 1.0]);
    let sample = |x, y, index| {
        let warp = crate::spatial::Warp::from(UvSettings::Transform(Transform {
            offset_x: x,
            offset_y: y,
            ..Transform::default()
        }));
        warp.sample(&source, index, (2, 2))
    };
    assert_eq!(sample(25.0, 0.0, 0), 0.125);
    assert_eq!(sample(0.0, 25.0, 0), 0.25);
    assert_eq!(sample(-25.0, 0.0, 3), 0.75);
    for index in 0..4 {
        assert_eq!(sample(25.0, -25.0, index), 0.4375);
        assert_eq!(sample(-975.0, 875.0, index), 0.4375);
        assert_eq!(sample(1000.0, -700.0, index), source.value(index));
    }
}

#[test]
fn fractional_repeat_matches_periodic_sampling_on_odd_sized_and_single_axis_textures() {
    for (width, height) in [(7, 5), (1, 9), (13, 1), (1, 1), (63, 23)] {
        let count = width * height;
        let plane = Plane::samples((0..count).map(|p| (p % 13) as f32 * 0.125 - 0.25).collect());
        for (x, y) in [
            (0.01, -0.02),
            (-3.75, 4.0),
            (999.0, -997.0),
            (-100.0, 100.0),
        ] {
            let warp = crate::spatial::Warp::from(UvSettings::Transform(Transform {
                offset_x: x,
                offset_y: y,
                ..Transform::default()
            }));
            for i in 0..count {
                let sx = (i % width) as f64 - x as f64 * width as f64 / 100.0;
                let sy = (i / width) as f64 - y as f64 * height as f64 / 100.0;
                let (dx, dy) = (sx - sx.floor(), sy - sy.floor());
                let mut expected = 0.0;
                for (u, fx) in [(0, 1.0 - dx), (1, dx)] {
                    for (v, fy) in [(0, 1.0 - dy), (1, dy)] {
                        let col = (sx.floor() as i32 + u).rem_euclid(width as i32) as u32;
                        let row = (sy.floor() as i32 + v).rem_euclid(height as i32) as u32;
                        expected += plane.value((row * width + col) as usize) as f64 * fx * fy;
                    }
                }
                let actual = warp.sample(&plane, i as usize, (width, height));
                assert!(
                    (actual as f64 - expected).abs() < 5e-6,
                    "sample {i} at {x}%, {y}%"
                );
            }
        }
    }
}

#[test]
fn seamless_transform_joins_partial_tiles_and_leaves_whole_periods_and_interiors_unchanged() {
    let size = 128;
    let extent = (size as u32, size as u32);
    let cycle = |x: usize| ((x as f32 + 0.5) * std::f32::consts::TAU / size as f32).sin();
    let plane = Plane::samples(
        (0..size * size)
            .map(|p| 0.5 + 0.30 * cycle(p % size) + 0.18 * cycle(p / size))
            .collect(),
    );
    let jump = |pixels: &[f32]| {
        (0..size)
            .flat_map(|i| {
                [
                    (pixels[i * size] - pixels[i * size + size - 1]).abs(),
                    (pixels[i] - pixels[i + size * (size - 1)]).abs(),
                ]
            })
            .fold(0.0, f32::max)
    };
    for (percent, rotation, aligned) in [
        (100.0, 0.0, true),
        (50.0, 90.0, true),
        (80.0, 0.0, false),
        (100.0, 30.0, false),
    ] {
        let render = |seamless| {
            let warp = crate::spatial::Warp::from(UvSettings::Transform(Transform {
                percent,
                rotation,
                seamless,
                offset_x: 7.0,
                offset_y: -3.0,
                ..Transform::default()
            }));
            (0..size * size)
                .map(|index| warp.sample(&plane, index, extent))
                .collect::<Vec<_>>()
        };
        let raw = render(false);
        let corrected = render(Transform::default().seamless);
        if aligned {
            assert_eq!(raw, corrected);
        } else {
            assert!(jump(&raw) > 0.15);
            assert!(jump(&corrected) < 0.06, "seam jump {}", jump(&corrected));
            for y in 8..size - 8 {
                let range = y * size + 8..(y + 1) * size - 8;
                assert_eq!(raw[range.clone()], corrected[range]);
            }
        }
    }
}

#[test]
fn repeat_resizes_across_edges_before_offsets_and_pointwise_channel_operations() {
    let mut target = output();
    target.export.size = Size::Fixed(256);
    target.inputs.r = wire("shift", Socket::R);
    let graph = project(
        vec![
            uv_node(
                "shift",
                "combine",
                Socket::RGBA,
                UvSettings::Transform(Transform {
                    offset_x: 12.5,
                    offset_y: -25.0,
                    ..Transform::default()
                }),
            ),
            combine_node(
                vec![Socket::R],
                OutputInputs {
                    r: wire("split", Socket::A),
                    g: fill(0.0),
                    b: fill(0.0),
                    a: fill(1.0),
                },
            ),
            split_node("source", vec![Socket::A]),
            image("source", 2, 2),
        ],
        target,
    );
    let packed = pack_test_image(
        &graph,
        (2, 2),
        [
            Plane::Constant(0.0),
            Plane::Constant(0.0),
            Plane::Constant(0.0),
            Plane::samples(vec![1.0, 0.0, 0.0, 1.0]),
        ],
    );
    // Both sides of a texel on this repeating checker must be symmetrical.
    let shifted = |x: usize, y: usize| packed.pixels[((y + 192) % 256) * 256 + (x + 32) % 256][0];
    for i in 0..128 {
        assert!(
            (shifted(i, 63) - shifted(127 - i, 63)).abs() < 1e-5,
            "x = {i}"
        );
        assert!(
            (shifted(63, i) - shifted(63, 127 - i)).abs() < 1e-5,
            "y = {i}"
        );
    }
}

#[test]
fn consecutive_uv_scales_sample_the_discrete_intermediate_raster() {
    let multiply = Node::Math {
        id: "multiply".into(),
        op: MathKind::Multiply,
        position: pos(),
        inputs: MathInputs {
            a: wire("source", Socket::A),
            b: fill(2.0),
            alpha: None,
        },
    };
    let small = uv_node(
        "small",
        "multiply",
        Socket::Value,
        UvSettings::Transform(Transform {
            percent: 50.0,
            ..Transform::default()
        }),
    );
    let large = uv_node(
        "large",
        "small",
        Socket::A,
        UvSettings::Transform(Transform {
            percent: 200.0,
            ..Transform::default()
        }),
    );
    let mut output = output();
    output.inputs.a = wire("large", Socket::A);
    let project = project(vec![large, small, multiply, image("source", 5, 1)], output);
    let result = pack_test_image(
        &project,
        (5, 1),
        [
            Plane::Constant(0.0),
            Plane::Constant(0.0),
            Plane::Constant(0.0),
            Plane::samples(vec![0.0, 0.0, 0.5, 0.0, 0.0]),
        ],
    );
    for (pixel, expected) in result.pixels.iter().zip([0.0, 0.5, 1.0, 0.5, 0.0]) {
        assert!(
            (pixel[3] - expected).abs() < 1e-5,
            "expected {expected}, got {}",
            pixel[3]
        );
    }
}

#[test]
fn radial_wraps_strips_in_both_axes_and_interpolates_across_the_seam() {
    let (width, height) = (65, 49);
    for vertical in [false, true] {
        let radial = uv_node(
            "radial",
            "source",
            Socket::RGBA,
            UvSettings::Radial { vertical, twist: 100.0 },
        );
        let mut output = output();
        output.inputs.a = wire("radial", Socket::A);
        output.inputs.r = wire("radial", Socket::R);
        let project = project(vec![radial, image("source", width, height)], output);
        let mut stripe = Vec::new();
        let mut angle_ramp = Vec::new();
        for y in 0..height {
            for x in 0..width {
                let (radius, size, angle, angle_size) = if vertical {
                    (x, width, y, height)
                } else {
                    (y, height, x, width)
                };
                stripe.push(if radius.abs_diff(size / 2) <= 2 {
                    1.0
                } else {
                    0.0
                });
                angle_ramp.push(angle as f32 / (angle_size - 1) as f32);
            }
        }
        let result = pack_test_image(
            &project,
            (width, height),
            [
                Plane::samples(angle_ramp),
                Plane::Constant(0.0),
                Plane::Constant(0.0),
                Plane::samples(stripe),
            ],
        );
        let pixel = |x, y| result.pixels[(y * width as usize) + x];
        assert_eq!(pixel(32, 24)[3], 0.0);
        assert!(pixel(44, 24)[3] > 0.95);
        assert!(pixel(32, 12)[3] > 0.95);
        assert_eq!(pixel(0, 0)[3], 0.0);
        assert!((pixel(32, 12)[0] - 0.5).abs() < 1e-5);
    }
}

#[test]
fn radial_twist_keeps_the_legacy_mapping_and_changes_the_interior() {
    const EXTENT: (u32, u32) = (65, 49);
    for vertical in [false, true] {
        let legacy = serde_json::from_value::<UvSettings>(serde_json::json!({
            "op": "radial", "vertical": vertical
        })).unwrap();
        let plain = UvSettings::Radial { vertical, twist: 100.0 };
        let twist = UvSettings::Radial { vertical, twist: 200.0 };
        let mut output = output();
        output.inputs.r = wire("radial", Socket::R);
        let mut graph = project(
            vec![uv_node("radial", "source", Socket::R, legacy), image("source", EXTENT.0, EXTENT.1)],
            output,
        );
        let angle_mask = (0..EXTENT.0 * EXTENT.1).map(|p| {
            let second_half = if vertical { p / EXTENT.0 >= EXTENT.1 / 2 } else { p % EXTENT.0 >= EXTENT.0 / 2 };
            if second_half { 1.0 } else { 0.0 }
        }).collect();
        let raster = Plane::samples(angle_mask);
        let render = |graph: &Project| pack_test_image(
            graph, EXTENT, [raster.clone(), Plane::Constant(0.0), Plane::Constant(0.0), Plane::Constant(1.0)],
        );
        let before = render(&graph);
        graph.nodes[0] = uv_node("radial", "source", Socket::R, plain);
        assert_eq!(render(&graph).pixels, before.pixels);
        graph.nodes[0] = uv_node("radial", "source", Socket::R, twist);
        let twisted = render(&graph);
        let inner = 24 * EXTENT.0 as usize + 44;
        let outside_ring = 24 * EXTENT.0 as usize + 56;
        assert_eq!((before.pixels[inner][0], twisted.pixels[inner][0]), (0.0, 1.0));
        assert_eq!(twisted.pixels[outside_ring], before.pixels[outside_ring]);
        assert_eq!(twisted.pixels[0], before.pixels[0]);
    }
}

#[test]
fn save_rejects_an_oversized_project_before_replacing_a_readable_file() {
    const LIMIT: usize = 16 * 1024 * 1024;
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("working.cpk");
    let mut at_limit = project(vec![], output());
    at_limit.outputs[0].name.clear();
    let overhead = serde_json::to_vec_pretty(&at_limit).unwrap().len() + 1;
    at_limit.outputs[0].name = "x".repeat(LIMIT - overhead);

    save(&path, at_limit.clone(), false).unwrap();
    let saved = std::fs::read(&path).unwrap();
    assert_eq!(saved.len(), LIMIT);
    assert_eq!(load(&path).unwrap().outputs[0].name.len(), LIMIT - overhead);
    let different = project(vec![], output());
    assert!(save(&path, different, false).is_err());
    assert_eq!(std::fs::read(&path).unwrap(), saved);

    let mut too_large = at_limit;
    too_large.outputs[0].name.push('x');
    let err = save(&path, too_large, true).unwrap_err();
    assert!(err.to_string().contains("exceeds 16 MiB"));
    assert_eq!(std::fs::read(&path).unwrap(), saved);
    assert_eq!(load(&path).unwrap().outputs[0].name.len(), LIMIT - overhead);
}

#[test]
fn an_oversized_portable_project_leaves_the_destination_untouched() {
    let parent = tempfile::tempdir().unwrap();
    let existing = parent.path().join("Example - Copy");
    std::fs::create_dir(&existing).unwrap();
    std::fs::write(existing.join("keep.txt"), b"keep").unwrap();
    let mut graph = project(vec![], output());
    graph.outputs[0].name = "x".repeat(16 * 1024 * 1024);
    let err = save_copy(parent.path(), "Example", graph).unwrap_err();
    assert!(err.to_string().contains("exceeds 16 MiB"));
    assert_eq!(std::fs::read(existing.join("keep.txt")).unwrap(), b"keep");
    assert_eq!(std::fs::read_dir(parent.path()).unwrap().count(), 1);
}

#[test]
fn portable_copy_survives_moving_without_the_original_textures() {
    let root = tempfile::tempdir().unwrap();
    let first_folder = root.path().join("first");
    let second_folder = root.path().join("second");
    std::fs::create_dir(&first_folder).unwrap();
    std::fs::create_dir(&second_folder).unwrap();
    let first = first_folder.join("mask.png");
    let second = second_folder.join("mask.png");
    for (path, tone) in [(&first, 85), (&second, 193)] {
        image::GrayImage::from_pixel(2, 1, image::Luma([tone])).save(path).unwrap();
    }
    let mut image = image("mask", 2, 1);
    if let Node::Image { path, .. } = &mut image {
        *path = first.to_string_lossy().into_owned();
    }
    let mut output = output();
    output.inputs.a = wire("mask", Socket::R);
    output.export.save_dir = root.path().join("private-path").to_string_lossy().into_owned();
    output.export.copy_dir = output.export.save_dir.clone();
    output.export.also_copy = true;
    let mut graph = project(vec![image], output);
    graph.library = vec![first.to_string_lossy().into_owned(), second.to_string_lossy().into_owned()];

    let taken = root.path().join("Example - Copy");
    std::fs::create_dir(&taken).unwrap();
    std::fs::write(taken.join("marker.txt"), b"keep").unwrap();
    let copy = save_copy(root.path(), "Example", graph.clone()).unwrap();
    assert!(copy.ends_with("Example - Copy 2/Project.cpk"));
    assert_eq!(std::fs::read(taken.join("marker.txt")).unwrap(), b"keep");
    let json = std::fs::read_to_string(&copy).unwrap();
    assert!(!json.contains("private-path") && !json.contains(".channel-packer-"));
    let moved = root.path().join("Moved copy");
    std::fs::rename(copy.parent().unwrap(), &moved).unwrap();
    std::fs::remove_file(first).unwrap();
    std::fs::remove_file(second).unwrap();
    let reopened = load(&moved.join("Project.cpk")).unwrap();
    let value = |path: &str| image_io::decode(path.as_ref()).unwrap().planes[0].value(0);
    assert_eq!(reopened.library.len(), 2);
    assert!((value(&reopened.library[0]) - 85.0 / 255.0).abs() < 1e-6);
    assert!((value(&reopened.library[1]) - 193.0 / 255.0).abs() < 1e-6);
    let Node::Image { path, .. } = &reopened.nodes[0] else { panic!("Missing image"); };
    assert_eq!(path, &reopened.library[0]);
    assert!(Path::new(&reopened.outputs[0].export.save_dir).ends_with("Moved copy/Packed"));
    assert!(!reopened.outputs[0].export.also_copy && reopened.outputs[0].export.copy_dir.is_empty());
    assert!(save_copy(root.path(), "Incomplete", graph).is_err());
    assert!(!root.path().join("Incomplete - Copy").exists());
    assert!(std::fs::read_dir(root.path()).unwrap().all(|entry| {
        !entry.unwrap().file_name().to_string_lossy().starts_with(".channel-packer-")
    }));
}

#[test]
fn legacy_circles_load_as_shapes_and_keep_their_mask_and_wires() {
    let old = serde_json::json!({
        "kind": "circle", "id": "circle", "position": { "x": 20, "y": -5 },
        "softness": 20, "invert": true
    });
    let Node::Shape { settings, .. } = serde_json::from_value::<Node>(old.clone()).unwrap() else {
        panic!("Legacy node did not load as a Shapes node");
    };
    assert_eq!(settings.form, ShapeForm::Circle);
    assert_eq!((settings.size, settings.size_x, settings.size_y), (75.0, 100.0, 100.0));
    assert_eq!(settings.corners, 0);

    let extent = (41, 31);
    let mut output = output();
    output.inputs.a = wire("circle", Socket::Value);
    output.inputs.r = wire("source", Socket::R);
    let mut saved = serde_json::to_value(project(vec![image("source", extent.0, extent.1)], output)).unwrap();
    saved["nodes"].as_array_mut().unwrap().push(old);
    saved["nodes"][1]["size"] = serde_json::json!(67);
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("old.cpk");
    std::fs::write(&path, serde_json::to_vec(&saved).unwrap()).unwrap();
    let graph = load(&path).unwrap();
    let render = |graph: &Project| {
        pack_test_image(graph, extent, std::array::from_fn(|_| Plane::Constant(0.0)))
    };
    let before = render(&graph);
    for (i, sample) in before.pixels.iter().enumerate() {
        let x = ((i % 41) as f32 + 0.5) / 41.0 - 0.5;
        let y = ((i / 41) as f32 + 0.5) / 31.0 - 0.5;
        let x = x * (41.0 / 31.0);
        let radius = 2.0 * (x * x + y * y).sqrt();
        let inner = 0.67_f32 * (1.0 - 0.2);
        let t = ((radius - inner) / (0.67 - inner)).clamp(0.0, 1.0);
        let expected = 1.0 - (1.0 - t * t * (3.0 - 2.0 * t));
        assert_eq!(sample[3], expected, "legacy mask sample {i}");
    }
    save(&path, graph, true).unwrap();
    let normalized: serde_json::Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    assert_eq!(normalized["nodes"][1]["kind"], "shape");
    let reopened = load(&path).unwrap();
    assert_eq!(reopened.outputs[0].inputs.a.source.as_ref().unwrap().node_id, "circle");
    assert_eq!(render(&reopened).pixels, before.pixels);
}

#[test]
fn shapes_pack_a_square_a_polygon_and_lines_on_a_rectangular_canvas() {
    let extent = (81, 61);
    let mut output = output();
    output.inputs.r = wire("source", Socket::R);
    output.inputs.a = wire("mask", Socket::Value);
    let mask = |settings| Node::Shape { id: "mask".into(), position: pos(), settings };
    let base = ShapeSettings { size: 80.0, ..ShapeSettings::default() };
    let mut graph = project(vec![mask(base), image("source", extent.0, extent.1)], output);
    let mut render = |settings| {
        graph.nodes[0] = mask(settings);
        pack_test_image(&graph, extent, std::array::from_fn(|_| Plane::Constant(0.0))).pixels
    };
    let at = |samples: &[[f32; 4]], x, y| samples[((30 + y) * 81 + (40 + x)) as usize][3];
    let circle = render(base);
    let square = render(ShapeSettings { form: ShapeForm::Square, ..base });
    assert_eq!((at(&circle, 20, 20), at(&square, 20, 20)), (0.0, 1.0));
    let diamond = render(ShapeSettings { corners: 4, ..base });
    assert_eq!((at(&diamond, 15, 15), at(&diamond, 0, -21)), (0.0, 1.0));
    let triangle = render(ShapeSettings { corners: 3, ..base });
    assert_eq!((at(&triangle, 0, -20), at(&triangle, 0, 20)), (1.0, 0.0));
    let hexagon = render(ShapeSettings { corners: 6, ..base });
    let fine = render(ShapeSettings { corners: 36, ..base });
    assert!(fine.iter().filter(|pixel| pixel[3] == 1.0).count() >
        hexagon.iter().filter(|pixel| pixel[3] == 1.0).count());

    let ellipse = render(ShapeSettings { size_x: 50.0, size_y: 125.0, ..base });
    assert_eq!((at(&ellipse, 15, 0), at(&ellipse, 0, 23)), (0.0, 1.0));

    let line = ShapeSettings { form: ShapeForm::Line, thickness: 20.0, softness: 50.0, ..base };
    let horizontal = render(line);
    let vertical = render(ShapeSettings { vertical: true, ..line });
    assert_eq!((at(&horizontal, 10, 0), at(&horizontal, 0, 10)), (1.0, 0.0));
    assert_eq!((at(&vertical, 10, 0), at(&vertical, 0, 10)), (0.0, 1.0));
    let soft = at(&horizontal, 0, 4);
    assert!((0.0..1.0).contains(&soft));
    assert!((at(&vertical, 4, 0) - soft).abs() < 1e-5);
    assert!((at(&horizontal, 22, 4) - soft).abs() < 1e-6);
    assert!((at(&vertical, 4, 22) - soft).abs() < 1e-5);
    assert_eq!((at(&horizontal, 24, 0), at(&horizontal, 25, 0)), (1.0, 0.0));
    assert_eq!((at(&vertical, 0, 24), at(&vertical, 0, 25)), (1.0, 0.0));
    assert!(render(ShapeSettings { thickness: 0.0, ..line }).iter().all(|pixel| pixel[3] == 0.0));
    assert!(render(ShapeSettings { size_x: 0.0, invert: true, ..base }).iter().all(|pixel| pixel[3] == 1.0));
}

#[test]
fn imports_more_raster_formats_with_color_precision_and_alpha() {
    use image::{ImageFormat, Rgb, Rgba, RgbaImage};

    let folder = tempfile::tempdir().unwrap();
    let rgba = RgbaImage::from_fn(4, 4, |x, _| {
        if x < 2 { Rgba([255, 0, 0, 255]) } else { Rgba([0, 255, 0, 0]) }
    });
    let cases = [
        ("raster.webp", ImageFormat::WebP, "WebP"),
        ("raster.gif", ImageFormat::Gif, "GIF"),
        ("raster.bmp", ImageFormat::Bmp, "BMP"),
        ("raster.ico", ImageFormat::Ico, "ICO"),
        ("raster.qoi", ImageFormat::Qoi, "QOI"),
        ("raster.ff", ImageFormat::Farbfeld, "Farbfeld"),
        ("raster.pam", ImageFormat::Pnm, "PNM"),
    ];
    for (name, format, label) in cases {
        let path = folder.path().join(name);
        if format == ImageFormat::Farbfeld {
            image::DynamicImage::ImageRgba8(rgba.clone())
                .to_rgba16()
                .save_with_format(&path, format)
                .unwrap();
        } else {
            rgba.save_with_format(&path, format).unwrap();
        }
        let image = image_io::decode(&path).unwrap_or_else(|err| panic!("{name}: {err:#}"));
        assert_eq!(image.extent(), (4, 4), "{name}");
        assert_eq!(image.info.format, label);
        assert!(image.planes[0].value(0) > 0.95, "{name}");
        assert_eq!(image.planes[3].value(0), 1.0, "{name}");
        if matches!(format, ImageFormat::WebP | ImageFormat::Gif | ImageFormat::Ico | ImageFormat::Qoi | ImageFormat::Farbfeld | ImageFormat::Pnm) {
            assert_eq!(image.planes[3].value(3), 0.0, "{name}");
        }
    }

    let path = folder.path().join("raster.bmp");
    let dib = folder.path().join("raster.dib");
    std::fs::write(&dib, &std::fs::read(path).unwrap()[14..]).unwrap();
    let dib_image = image_io::decode(&dib).unwrap();
    assert_eq!(dib_image.extent(), (4, 4));
    assert_eq!(dib_image.planes[0].value(0), 1.0);
    assert_eq!(dib_image.planes[1].value(3), 1.0);
    assert_eq!(dib_image.planes[3].value(3), 0.0);

    let rgb = folder.path().join("simple.bmp");
    image::DynamicImage::ImageRgba8(rgba).to_rgb8().save(&rgb).unwrap();
    std::fs::write(&dib, &std::fs::read(rgb).unwrap()[14..]).unwrap();
    let dib_image = image_io::decode(&dib).unwrap();
    assert_eq!(dib_image.extent(), (4, 4));
    assert_eq!(dib_image.planes[3].value(3), 1.0);

    let hdr = folder.path().join("radiance.rgbe");
    image::codecs::hdr::HdrEncoder::new(std::fs::File::create(&hdr).unwrap())
        .encode(&[Rgb([2.0, 0.5, 0.25])], 1, 1).unwrap();
    let image = image_io::decode(&hdr).unwrap();
    assert_eq!(image.info.bit_depth, 32);
    assert!((image.planes[0].value(0) - 2.0).abs() < 0.01);
}

#[test]
fn imports_svg_and_svgz_without_reading_linked_files() {
    use std::io::Write;
    let folder = tempfile::tempdir().unwrap();
    let linked = folder.path().join("linked.png");
    image::RgbaImage::from_pixel(2, 2, image::Rgba([255, 255, 255, 255])).save(&linked).unwrap();
    let href = linked.to_string_lossy().replace('\\', "/");
    let svg = format!(r##"<svg xmlns="http://www.w3.org/2000/svg" width="8" height="4">
        <rect width="4" height="4" fill="#ff0000" opacity=".5"/>
        <image x="4" y="0" width="4" height="4" href="{href}"/>
    </svg>"##);
    let plain = folder.path().join("shape.svg");
    std::fs::write(&plain, &svg).unwrap();
    let zipped = folder.path().join("shape.svgz");
    let mut encoder = flate2::write::GzEncoder::new(std::fs::File::create(&zipped).unwrap(), flate2::Compression::default());
    encoder.write_all(svg.as_bytes()).unwrap();
    encoder.finish().unwrap();

    let scanned = crate::assets::scan(vec![folder.path().to_string_lossy().into_owned()]);
    assert_eq!(scanned.paths.len(), 3);
    for path in [plain, zipped] {
        let image = image_io::decode(&path).unwrap();
        assert_eq!(image.info.layout, Layout::RGBA);
        assert_eq!(image.extent(), (8, 4));
        assert_eq!(image.planes[0].value(0), 1.0);
        assert!((image.planes[3].value(0) - 0.5).abs() < 0.005);
        assert_eq!(image.planes[3].value(7), 0.0);
    }
}

#[cfg(windows)]
#[test]
fn windows_codec_adapter_reads_jpeg_xr() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("test.jxr");
    std::fs::write(&path, include_bytes!("../tests/fixtures/two-by-two.jxr")).unwrap();
    let decoded = image_io::decode(&path).unwrap();
    assert_eq!(decoded.extent(), (2, 2));
    assert_eq!(decoded.info.format, "JXR");
    assert!(decoded.planes[0].value(0) > 0.85);
    assert!(decoded.planes[2].value(0) < 0.15);
}

#[test]
fn circle_mask_has_a_hard_or_soft_edge_and_round_trips_inversion() {
    let (width, height) = (65, 49);
    let mut output = output();
    output.inputs.a = wire("circle", Socket::Value);
    output.inputs.r = wire("source", Socket::R);
    let mut project = project(
        vec![
            Node::Shape {
                id: "circle".into(),
                position: pos(),
                settings: ShapeSettings::default(),
            },
            image("source", width, height),
        ],
        output,
    );
    let render = |project: &Project| {
        pack_test_image(
            project,
            (width, height),
            std::array::from_fn(|_| Plane::Constant(0.0)),
        )
    };
    let center = 24 * width as usize + 32;
    let x_edge = center + 13;
    let y_edge = center + 13 * width as usize;
    let hard = render(&project);
    assert_eq!(hard.pixels[center][3], 1.0);
    assert_eq!(hard.pixels[0][3], 0.0);
    assert_eq!(hard.pixels[x_edge][3], 1.0);
    project.nodes[0] = Node::Shape {
        id: "circle".into(),
        position: pos(),
        settings: ShapeSettings { softness: 80.0, invert: true, ..ShapeSettings::default() },
    };
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("circle.cpk");
    crate::project::save(&path, project, true).unwrap();
    let saved = crate::project::load(&path).unwrap();
    assert!(matches!(
        saved.nodes[0],
        Node::Shape {
            settings: ShapeSettings { softness: 80.0, invert: true, .. },
            ..
        }
    ));
    let soft = render(&saved);
    assert_eq!(soft.pixels[center][3], 0.0);
    assert_eq!(soft.pixels[0][3], 1.0);
    assert!((0.3..0.95).contains(&soft.pixels[x_edge][3]));
    assert!((soft.pixels[x_edge][3] - soft.pixels[y_edge][3]).abs() < 1e-5);
}

#[test]
fn saved_spatial_graph_exports_a_scaled_ring_and_circle_to_png() {
    use crate::{assets::ImageCache, export};

    let folder = tempfile::tempdir().unwrap();
    let source_path = folder.path().join("strip.png");
    image::GrayImage::from_fn(65, 49, |_, y| {
        image::Luma([if y.abs_diff(24) <= 2 { 255 } else { 0 }])
    })
    .save(&source_path)
    .unwrap();

    let mut output = output();
    output.inputs = OutputInputs {
        r: wire("scale", Socket::R),
        g: fill(0.0),
        b: fill(0.0),
        a: wire("circle", Socket::Value),
    };
    output.export.save_dir = folder.path().to_string_lossy().into_owned();
    let graph = project(
        vec![
            uv_node(
                "scale",
                "radial",
                Socket::RGBA,
                UvSettings::Transform(Transform {
                    percent: 50.0,
                    ..Transform::default()
                }),
            ),
            Node::Shape {
                id: "circle".into(),
                position: pos(),
                settings: ShapeSettings { softness: 20.0, ..ShapeSettings::default() },
            },
            uv_node(
                "radial",
                "source",
                Socket::R,
                UvSettings::Radial { vertical: false, twist: 100.0 },
            ),
            Node::Image {
                id: "source".into(),
                position: pos(),
                path: source_path.to_string_lossy().into_owned(),
                info: info(65, 49, Layout::GRAY),
            },
        ],
        output,
    );

    let project_path = folder.path().join("spatial.cpk");
    crate::project::save(&project_path, graph, true).unwrap();
    let loaded = crate::project::load(&project_path).unwrap();
    let ids = [loaded.outputs[0].id.clone()];
    let cache = ImageCache::default();
    let reports = export::run(&cache, &loaded, &ids, &[]).unwrap();
    assert!(reports[0].error.is_none(), "{:?}", reports[0].error);
    let png = image::open(folder.path().join("Packed.png"))
        .unwrap()
        .to_rgba8();
    assert_eq!(png.dimensions(), (65, 49));
    assert_eq!(png.get_pixel(32, 24).0, [0, 0, 0, 255]);
    assert!(png.get_pixel(38, 24)[0] > 240);
    assert_eq!(png.get_pixel(0, 0).0, [0; 4]);
}

#[test]
fn packing_source_fill_invert_and_premultiplication() {
    let mut output = output();
    output.inputs.r = wire("source", Socket::R);
    output.inputs.g = Input {
        invert: true,
        ..wire("source", Socket::A)
    };
    output.inputs.b = fill(0.25);
    output.inputs.a = Input {
        invert: true,
        ..fill(0.75)
    };
    let mut project = project(vec![image("source", 1, 1)], output);
    assert_eq!(rendered(&project).pixels[0], [0.125, 0.75, 0.25, 0.25]);
    project.outputs[0].export.straight_alpha = false;
    assert_eq!(
        rendered(&project).pixels[0],
        [0.03125, 0.1875, 0.0625, 0.25]
    );
}

#[test]
fn resamples_to_largest_actual_source_dimensions() {
    let mut output = output();
    output.inputs.r = wire("wide", Socket::A);
    output.inputs.b = wire("small", Socket::R);
    let result = rendered(&project(
        vec![image("wide", 1, 1), image("small", 2, 2)],
        output,
    ));
    assert_eq!(result.extent, (4, 2));
    assert!(result
        .pixels
        .iter()
        .all(|pixel| (pixel[2] - 0.4).abs() < 1e-6));
}

#[test]
fn png_rgba_alpha_round_trip_is_bit_exact() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("alpha.png");
    for depth in [8, 16] {
        let max = if depth == 8 { 255 } else { 65535 };
        let pixels: Vec<_> = (0..=max)
            .map(|a| [0.75, 0.5, 0.25, a as f32 / max as f32])
            .collect();
        let bytes = image_io::encode(
            Format::Png,
            depth,
            95,
            false,
            (256, if depth == 8 { 1 } else { 256 }),
            &pixels,
        )
        .unwrap();
        std::fs::write(&path, bytes).unwrap();
        let image = image_io::decode(&path).unwrap();
        assert_eq!(image.info.bit_depth, depth);
        assert_eq!(image.info.layout, Layout::RGBA);
        assert!(
            image.planes[0].value(0) > 0.74,
            "RGB at alpha=0 must be preserved"
        );
        for a in 0..=max {
            assert_eq!(
                image_io::quantize(image.planes[3].value(a as usize), max),
                a
            );
        }
    }
}

#[test]
fn gray_graya_rgb_expand_with_correct_opaque_default() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("source.png");
    for (color, bytes, layout, expected) in [
        (
            png::ColorType::Grayscale,
            vec![61],
            Layout::GRAY,
            [61, 61, 61, 255],
        ),
        (
            png::ColorType::GrayscaleAlpha,
            vec![61, 23],
            Layout::GRAYA,
            [61, 61, 61, 23],
        ),
        (
            png::ColorType::Rgb,
            vec![61, 27, 38],
            Layout::RGB,
            [61, 27, 38, 255],
        ),
    ] {
        let mut encoder = png::Encoder::new(std::fs::File::create(&path).unwrap(), 1, 1);
        encoder.set_color(color);
        encoder
            .write_header()
            .unwrap()
            .write_image_data(&bytes)
            .unwrap();
        let image = image_io::decode(&path).unwrap();
        assert_eq!(image.info.layout, layout);
        assert_eq!(
            image.planes.map(|p| image_io::quantize(p.value(0), 255)),
            expected
        );
    }
}

#[test]
fn tga_and_tiff_straight_associated_and_origin() {
    let dir = tempfile::tempdir().unwrap();
    let opaque = [80.0 / 255.0, 60.0 / 255.0, 20.0 / 255.0, 0.0];
    let row = [200.0 / 255.0, 80.0 / 255.0, 40.0 / 255.0, 128.0 / 255.0];
    let premult = [100.0 / 255.0, 40.0 / 255.0, 20.0 / 255.0, row[3]];
    for format in [Format::Tga, Format::Tif] {
        let path = dir.path().join(format!("alpha.{}", format.extension()));
        for associated in [false, true] {
            let pixels = if associated {
                [premult, [0.0; 4]]
            } else {
                [row, opaque]
            };
            let bytes = image_io::encode(format, 8, 95, associated, (1, 2), &pixels).unwrap();
            if format == Format::Tga {
                assert_eq!(bytes[2], 2);
                assert_eq!(bytes[17], 8);
                assert_eq!(bytes[21], 0);
                assert_eq!(bytes[25], 128);
            } else {
                use tiff::{decoder::Decoder, tags::Tag};
                let mut reader = Decoder::new(Cursor::new(&bytes)).unwrap();
                assert_eq!(
                    reader.get_tag_u32_vec(Tag::ExtraSamples).unwrap(),
                    [if associated { 1 } else { 2 }]
                );
                assert_eq!(reader.get_tag_u32(Tag::Compression).unwrap(), 5);
            }
            std::fs::write(&path, bytes).unwrap();
            let image = image_io::decode(&path).unwrap();
            for c in 0..4 {
                assert!((image.planes[c].value(0) - row[c]).abs() <= 1.0 / 255.0);
                assert_eq!(
                    image.planes[c].value(1),
                    if associated { 0.0 } else { opaque[c] }
                );
            }
        }
    }
}

#[test]
fn tga_attribute_bits_distinguish_opaque_from_alpha() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("legacy.tga");
    let mut bytes = vec![0; 18];
    bytes[2] = 2;
    bytes[12] = 1;
    bytes[14] = 1;
    bytes[16] = 32;
    bytes.extend([0x0F, 0x20, 0xA0, 0x37]);
    for (attributes, expected) in [(0, 255), (8, 55)] {
        bytes[17] = attributes;
        std::fs::write(&path, &bytes).unwrap();
        let image = image_io::decode(&path).unwrap();
        assert_eq!(image_io::quantize(image.planes[3].value(0), 255), expected);
    }
}

#[test]
fn jpg_quality_95_has_three_full_resolution_components() {
    let bytes = image_io::encode(
        Format::Jpg,
        8,
        95,
        false,
        (2, 2),
        &[[0.8, 0.2, 0.1, 0.2]; 4],
    )
    .unwrap();
    let sof = bytes.windows(2).position(|m| m == [0xff, 0xc0]).unwrap();
    assert_eq!(bytes[sof + 9], 3);
    assert_eq!(
        [bytes[sof + 11], bytes[sof + 14], bytes[sof + 17]],
        [0x11; 3]
    );
    assert_eq!(
        image::load_from_memory_with_format(&bytes, image::ImageFormat::Jpeg)
            .unwrap()
            .color()
            .channel_count(),
        3
    );
}

#[test]
fn exr_half_and_float_preserve_signed_hdr_with_zip() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("linear.exr");
    let pixel = [-0.625, 2.45, 0.03, 0.511];
    for depth in [16, 32] {
        std::fs::write(
            &path,
            image_io::encode(Format::Exr, depth, 95, false, (2, 1), &[pixel; 2]).unwrap(),
        )
        .unwrap();
        let meta = exr::meta::MetaData::read_from_file(&path, true).unwrap();
        assert_eq!(
            meta.headers[0].compression,
            exr::prelude::Compression::ZIP16
        );
        let image = image_io::decode(&path).unwrap();
        assert_eq!(image.info.bit_depth, depth);
        for c in 0..4 {
            assert!(
                (image.planes[c].value(0) - pixel[c]).abs() <= if depth == 16 { 1e-3 } else { 0.0 }
            );
        }
        let proxy = image_io::proxy(&image, 1024, true).unwrap();
        assert_eq!(proxy.range[0], [-0.625, 1.0]);
        assert_eq!(proxy.range[1][0], 0.0);
        assert!((proxy.range[1][1] - 2.45).abs() <= 1e-3);
    }
}

fn operation(id: &str, op: MathKind, a: Input, b: Input, alpha: Option<Input>) -> Node {
    Node::Math {
        id: id.into(),
        op,
        position: pos(),
        inputs: MathInputs { a, b, alpha },
    }
}
#[test]
fn math_nodes_keep_signed_and_hdr_intermediates_and_detect_cycles() {
    use MathKind::*;
    assert_eq!(pack::math(Power, 0.5, 2.0, 0.0), 0.25);
    assert_eq!(pack::math(Power, 2.0, 2.0, 0.0), 4.0);
    assert_eq!(pack::math(Power, -2.0, 0.5, 0.0), 2.0_f32.sqrt());
    assert_eq!(pack::math(Power, 0.0, 0.0, 0.0), 1.0);
    assert_eq!(pack::math(Power, 0.0, -1.0, 0.0), 0.0);
    assert_eq!(pack::math(Divide, 2.0, -1e-6, 0.0), -2.0_f32 / 1e-5);
    assert_eq!(pack::math(Divide, 2.0, 0.0, 0.0), 2.0_f32 / 1e-5);
    assert_eq!(pack::math(Lerp, 2.0, 4.0, 0.0), 2.0);
    assert_eq!(pack::math(Lerp, 2.0, 4.0, 1.0), 4.0);
    assert_eq!(pack::math(Lerp, 2.0, 4.0, 0.5), 3.0);
    assert_eq!(pack::math(Lerp, 2.0, 4.0, 1.5), 5.0);
    let mut output = output();
    output.inputs.r = wire("mix", Socket::Value);
    output.inputs.g = wire("add", Socket::Value);
    output.inputs.b = wire("ratio", Socket::Value);
    output.inputs.a = wire("source", Socket::A);
    let nodes = vec![
        operation(
            "mix",
            Lerp,
            wire("power", Socket::Value),
            wire("mul", Socket::Value),
            Some(fill(0.5)),
        ),
        operation("power", Power, wire("sub", Socket::Value), fill(2.0), None),
        operation(
            "add",
            Add,
            wire("sub", Socket::Value),
            wire("power", Socket::Value),
            None,
        ),
        operation("sub", Subtract, fill(0.25), fill(2.25), None),
        operation("mul", Multiply, wire("sub", Socket::Value), fill(3.0), None),
        operation(
            "ratio",
            Divide,
            wire("power", Socket::Value),
            fill(-2.0),
            None,
        ),
        image("source", 1, 1),
    ];
    let mut project = project(nodes, output);
    assert_eq!(rendered(&project).pixels[0], [-1.0, 2.0, -2.0, 0.25]);
    if let Node::Math { inputs, .. } = &mut project.nodes[3] {
        inputs.a = wire("mix", Socket::Value);
    }
    assert!(project.ordered_nodes().is_err());
}

#[test]
fn export_detects_source_replacements_and_only_writes_approved_existing_files() {
    use crate::{assets::ImageCache, export};
    let temp = tempfile::tempdir().unwrap();
    let folder = temp.path();
    let destination = folder.join("Packed.png");
    let mut target = output();
    target.export.save_dir = folder.to_string_lossy().into_owned();
    target.export.size = Size::Fixed(256);
    let mut doc = project(vec![], target);
    let ids = ["output".to_owned()];
    let plan = export::plan(&doc, &ids).unwrap();
    assert!(plan.existing.is_empty());
    std::fs::write(&destination, b"arrived during export").unwrap();
    let cache = ImageCache::default();
    let refused = export::run(&cache, &doc, &ids, &plan.existing).unwrap();
    assert!(refused[0].error.is_some());
    assert_eq!(
        std::fs::read(&destination).unwrap(),
        b"arrived during export"
    );
    assert!(!export::plan(&doc, &ids).unwrap().overwrites_source);
    doc.library.push(destination.to_string_lossy().into_owned());
    assert!(export::plan(&doc, &ids).unwrap().overwrites_source);
    doc.nodes.push(Node::Image {
        id: "original".into(),
        path: doc.library.pop().unwrap(),
        position: pos(),
        info: info(256, 256, Layout::RGBA),
    });
    let plan = export::plan(&doc, &ids).unwrap();
    assert!(plan.overwrites_source);
    let approved = export::run(&cache, &doc, &ids, &plan.existing).unwrap();
    assert!(approved[0].error.is_none());
    assert_eq!(image::image_dimensions(destination).unwrap(), (256, 256));
}

#[test]
fn demo_project_exports_ellipse_and_identical_copy() {
    use crate::{assets::ImageCache, export};
    let project_path =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../examples/Rock_01/Rock_01.cpk");
    let mut demo = crate::project::load(&project_path).unwrap();
    let dir = tempfile::tempdir().unwrap();
    let primary = dir.path().join("Primary");
    let copy = dir.path().join("Copy");
    let id = demo.outputs[0].id.clone();
    demo.outputs[0].export.save_dir = primary.to_string_lossy().into_owned();
    demo.outputs[0].export.also_copy = true;
    demo.outputs[0].export.copy_dir = copy.to_string_lossy().into_owned();
    let ids = [id];
    assert!(export::plan(&demo, &ids).unwrap().existing.is_empty());

    let cache = ImageCache::default();
    let reports = export::run(&cache, &demo, &ids, &[]).unwrap();
    assert_eq!(reports.len(), 2);
    assert!(reports.iter().all(|report| report.error.is_none()));
    let file = primary.join("T_Rock_MRA.png");
    let copy_file = copy.join("T_Rock_MRA.png");
    let bytes = std::fs::read(&file).unwrap();
    assert_eq!(bytes, std::fs::read(&copy_file).unwrap());

    let original = cache.get(&demo.library[0]).unwrap();
    let packed = image_io::decode(&file).unwrap();
    assert_eq!(original.extent(), packed.extent());
    let width = packed.info.width as usize;
    let height = packed.info.height as usize;
    assert_eq!(packed.planes[3].value(0), 0.0);
    assert_eq!(packed.planes[3].value(height / 2 * width + width / 2), 1.0);
    assert!((0..width * height).all(|p| original.planes[3].value(p) == packed.planes[3].value(p)));
    assert!(packed.planes[0].value(0) > 0.0);
    assert_eq!(packed.planes[2].value(width / 2), 0.0);

    let existing = export::plan(&demo, &ids).unwrap().existing;
    assert_eq!(existing.len(), 2);
    let refused = export::run(&cache, &demo, &ids, &[]).unwrap();
    assert!(refused[0].error.is_some());
    assert_eq!(std::fs::read(&file).unwrap(), bytes);
    assert!(export::run(&cache, &demo, &ids, &existing)
        .unwrap()
        .iter()
        .all(|report| report.error.is_none()));
    demo.outputs[0].export.copy_dir = primary.to_string_lossy().into_owned();
    assert!(export::plan(&demo, &ids).is_err());
}

#[test]
fn saves_relative_project_paths_and_restores_math_graph() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("roundtrip.cpk");
    let absolute = dir.path().join("nested").join("alpha.png");
    let path = absolute.to_string_lossy();
    let mut source = image("source", 1, 1);
    if let Node::Image {
        path: node_path, ..
    } = &mut source
    {
        *node_path = path.to_string();
    }
    let math = operation(
        "power",
        MathKind::Power,
        wire("source", Socket::A),
        fill(2.0),
        None,
    );
    let mut output = output();
    output.inputs.a = wire("power", Socket::Value);
    output.export.save_dir = dir.path().join("Packed").to_string_lossy().into_owned();
    let mut project = project(vec![source, math], output);
    project.library.push(path.to_string());
    crate::project::save(&file, project, true).unwrap();
    let text = std::fs::read_to_string(&file).unwrap();
    assert!(text.contains("\"nested/alpha.png\""));
    assert!(text.contains("\"saveDir\": \"Packed\""));
    let loaded = crate::project::load(&file).unwrap();
    let expected = dunce::canonicalize(dir.path())
        .unwrap()
        .join("nested")
        .join("alpha.png");
    assert_eq!(loaded.library, [expected.to_string_lossy()]);
    let position = loaded
        .ordered_nodes()
        .unwrap()
        .iter()
        .map(|node| node.id())
        .collect::<Vec<_>>();
    assert_eq!(position, ["source", "power"]);
}

#[test]
fn flattened_psd_reads_full_precision_gray_and_alpha() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("composite.psd");
    let mut header = vec![0; 38];
    header[..6].copy_from_slice(b"8BPS\0\x01");
    header[12..14].copy_from_slice(&2_u16.to_be_bytes());
    header[14..18].copy_from_slice(&1_u32.to_be_bytes());
    header[18..22].copy_from_slice(&2_u32.to_be_bytes());
    header[22..24].copy_from_slice(&16_u16.to_be_bytes());
    header[24..26].copy_from_slice(&1_u16.to_be_bytes());
    let values = [183_u16, 20022, 532, 50013];
    let mut file = header.clone();
    file.extend(0_u16.to_be_bytes());
    file.extend(values.into_iter().flat_map(u16::to_be_bytes));
    std::fs::write(&path, file).unwrap();
    let raw = image_io::decode(&path).unwrap();
    assert_eq!(raw.info.bit_depth, 16);
    assert_eq!(raw.info.layout, Layout::GRAYA);
    assert!(raw.planes[..3]
        .iter()
        .all(|plane| image_io::quantize(plane.value(1), 65535) == 20022));

    use std::io::Write;
    let values = [
        values[0],
        values[1] - values[0],
        values[2],
        values[3] - values[2],
    ];
    let mut zlib = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::fast());
    zlib.write_all(
        &values
            .into_iter()
            .flat_map(u16::to_be_bytes)
            .collect::<Vec<_>>(),
    )
    .unwrap();
    header.extend(3_u16.to_be_bytes());
    header.extend(zlib.finish().unwrap());
    std::fs::write(&path, header).unwrap();
    let predicted = image_io::decode(&path).unwrap();
    assert_eq!(
        image_io::quantize(predicted.planes[3].value(1), 65535),
        50013
    );
    assert_eq!(image_io::quantize(predicted.planes[0].value(0), 65535), 183);
}

fn dds_word(bytes: &mut [u8], offset: usize, value: u32) {
    bytes[offset..offset + 4].copy_from_slice(&value.to_le_bytes());
}

fn fourcc_dds(width: u32, height: u32, fourcc: &[u8; 4]) -> Vec<u8> {
    let mut bytes = vec![0; 128];
    bytes[..4].copy_from_slice(b"DDS ");
    for (offset, value) in [
        (4, 124),
        (8, 0x81007),
        (12, height),
        (16, width),
        (76, 32),
        (80, 4),
        (108, 0x1000),
    ] {
        dds_word(&mut bytes, offset, value);
    }
    bytes[84..88].copy_from_slice(fourcc);
    bytes
}

fn dx10_dds(width: u32, height: u32, dxgi: u32, alpha_mode: u32) -> Vec<u8> {
    let mut bytes = fourcc_dds(width, height, b"DX10");
    for word in [dxgi, 3, 0, 1, alpha_mode] {
        bytes.extend_from_slice(&word.to_le_bytes());
    }
    bytes
}

fn bc3_solid(color: u16, alpha: u8) -> [u8; 16] {
    let mut block = [0; 16];
    block[..2].fill(alpha);
    block[8..10].copy_from_slice(&color.to_le_bytes());
    block[10..12].copy_from_slice(&color.to_le_bytes());
    block
}

#[test]
fn dds_folder_import_proxy_and_png_roundtrip_keep_bc3_alpha() {
    use crate::{
        assets::{self, ImageCache},
        export,
    };
    let root = tempfile::tempdir().unwrap();
    let nested = root.path().join("Textures").join("Nested");
    std::fs::create_dir_all(&nested).unwrap();
    let path = nested.join("Sparkles.DDS");
    let mut file = fourcc_dds(5, 3, b"DXT5");
    dds_word(&mut file, 8, 0xa1007); // The file also has a smaller mip.
    dds_word(&mut file, 20, 32);
    dds_word(&mut file, 28, 2);
    dds_word(&mut file, 108, 0x401008);
    file.extend(bc3_solid(0xf800, 0));
    file.extend(bc3_solid(0x07e0, 185));
    file.extend(bc3_solid(0, 255));
    std::fs::write(&path, file).unwrap();
    let scan = assets::scan(vec![
        root.path().to_string_lossy().into_owned(),
        path.to_string_lossy().into_owned(),
    ]);
    assert!(scan.errors.is_empty());
    assert_eq!(scan.paths.len(), 1);
    let path = &scan.paths[0];
    let cache = ImageCache::default();
    let image = cache.get(path).unwrap();
    assert_eq!(image.extent(), (5, 3));
    assert_eq!(image.info.layout, Layout::RGBA);
    assert_eq!(image.info.format, "DDS");
    assert_eq!(image.planes[0].value(0), 1.0, "BC3 keeps RGB at alpha=0");
    assert_eq!(image.planes[3].value(0), 0.0);
    assert_eq!(image.planes[3].value(4), 185.0 / 255.0);
    let proxy = cache.proxy(path).unwrap();
    let header_size = u32::from_le_bytes(proxy[..4].try_into().unwrap()) as usize;
    let first_pixel = header_size + 4;
    assert_eq!(&proxy[first_pixel..first_pixel + 4], &[255, 0, 0, 0]);
    assert_eq!(proxy[first_pixel + 19], 185);

    let mut output = output();
    output.inputs.r = wire("source", Socket::R);
    output.inputs.a = wire("source", Socket::A);
    output.export.save_dir = root.path().to_string_lossy().into_owned();
    let id = output.id.clone();
    let source = Node::Image {
        id: "source".into(),
        path: path.clone(),
        position: pos(),
        info: image.info.clone(),
    };
    let project = project(vec![source], output);
    let reports = export::run(&cache, &project, &[id], &[]).unwrap();
    assert!(reports[0].error.is_none(), "{:?}", reports[0].error);
    let result = image_io::decode(&root.path().join("Packed.png")).unwrap();
    assert_eq!(result.extent(), (5, 3));
    assert_eq!(result.planes[0].value(0), 1.0);
    assert_eq!(result.planes[3].value(0), 0.0);
    assert_eq!(result.planes[3].value(4), 185.0 / 255.0);
}

#[test]
fn dds_alpha_modes_are_applied_once() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Alpha.dds");
    let mut legacy = fourcc_dds(4, 4, b"DXT4");
    legacy.extend(bc3_solid(8 << 11, 128));
    std::fs::write(&path, legacy).unwrap();
    let image = image_io::decode(&path).unwrap();
    assert!((image.planes[0].value(0) - 66.0 / 128.0).abs() < 1e-6);
    for (mode, red, alpha) in [
        (1, 64.0 / 255.0, 128.0 / 255.0),
        (2, 0.5, 128.0 / 255.0),
        (3, 64.0 / 255.0, 1.0),
        (4, 64.0 / 255.0, 128.0 / 255.0),
    ] {
        let mut dx10 = dx10_dds(1, 1, 29, mode); // RGBA8 sRGB uses the stored channel values.
        dx10.extend([64, 32, 8, 128]);
        std::fs::write(&path, dx10).unwrap();
        let image = image_io::decode(&path).unwrap();
        assert!((image.planes[0].value(0) - red).abs() < 1e-6);
        assert_eq!(image.planes[3].value(0), alpha);
    }
}

#[test]
fn dds_preserves_r16_and_signed_rg_channels() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Channels.dds");
    let mut r16 = dx10_dds(2, 1, 56, 0);
    r16.extend([0, 0x80, 1, 0x80]);
    std::fs::write(&path, r16).unwrap();
    let image = image_io::decode(&path).unwrap();
    assert_eq!(image.info.bit_depth, 16);
    assert_eq!(image_io::quantize(image.planes[0].value(0), 65535), 0x8000);
    assert_eq!(image_io::quantize(image.planes[0].value(1), 65535), 0x8001);
    assert_eq!(image.planes[1].value(0), 0.0);
    assert_eq!(image.planes[2].value(0), 0.0);
    assert_eq!(image.planes[3].value(0), 1.0);
    let mut rg = dx10_dds(1, 1, 51, 0); // R8G8_SNORM.
    rg.extend([129, 127]);
    std::fs::write(&path, rg).unwrap();
    let image = image_io::decode(&path).unwrap();
    assert_eq!(image.planes[0].value(0), -1.0);
    assert_eq!(image.planes[1].value(0), 1.0);
    assert_eq!(image.planes[2].value(0), 0.0);
    assert_eq!(image.planes[3].value(0), 1.0);
}

#[test]
fn dds_honors_padded_scanlines() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Padded.dds");
    let mut bytes = fourcc_dds(1, 2, b"\0\0\0\0");
    for (offset, value) in [
        (8, 0x100f),
        (20, 4),
        (80, 0x40),
        (88, 24),
        (92, 0xff0000),
        (96, 0xff00),
        (100, 0xff),
    ] {
        dds_word(&mut bytes, offset, value);
    }
    bytes.extend([30, 20, 10, 0xEE, 60, 50, 40, 0xEE]);
    std::fs::write(&path, bytes).unwrap();
    let image = image_io::decode(&path).unwrap();
    assert_eq!(image.planes[0].value(0), 10.0 / 255.0);
    assert_eq!(image.planes[0].value(1), 40.0 / 255.0);
    assert_eq!(image.planes[3].value(1), 1.0);
}

#[test]
fn dds_rejects_truncated_or_unsupported_base_surfaces() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Bad.dds");
    let mut truncated = fourcc_dds(4, 4, b"DXT5");
    truncated.extend([0; 15]);
    let mut array = dx10_dds(4, 4, 77, 0);
    dds_word(&mut array, 140, 2);
    for (bytes, expected) in [
        (truncated, "Truncated DDS base image"),
        (array, "single 2D texture"),
        (
            fourcc_dds(16384, 16384, b"DXT5"),
            "Unsupported image dimensions",
        ),
    ] {
        std::fs::write(&path, bytes).unwrap();
        let error = image_io::decode(&path).unwrap_err();
        assert!(format!("{error:#}").contains(expected), "{error:#}");
    }
}

#[test]
fn bc3_always_uses_four_color_entries() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Endpoints.dds");
    for (first, second, expected) in [
        (0x001f, 0xf800_u16, [170, 0, 85, 128]),
        (0xf800, 0xf800_u16, [255, 0, 0, 128]),
    ] {
        let mut block = bc3_solid(first, 128);
        block[10..12].copy_from_slice(&second.to_le_bytes());
        block[12..].fill(0xff); // All texels use the fourth color.
        let mut file = fourcc_dds(3, 2, b"DXT5");
        file.extend(block);
        std::fs::write(&path, file).unwrap();
        let image = image_io::decode(&path).unwrap();
        assert_eq!(
            image
                .planes
                .map(|plane| image_io::quantize(plane.value(5), 255)),
            expected
        );
    }
}
