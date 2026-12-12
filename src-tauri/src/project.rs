use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub enum Layout {
    GRAY,
    GRAYA,
    RGB,
    RGBA,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    pub width: u32,
    pub height: u32,
    pub bit_depth: u8,
    pub layout: Layout,
    pub format: String,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub enum Socket {
    R,
    G,
    B,
    A,
    Value,
    RGB,
    RGBA,
}

impl Socket {
    pub fn channel(self) -> Option<usize> {
        match self {
            Self::R => Some(0),
            Self::G => Some(1),
            Self::B => Some(2),
            Self::A => Some(3),
            Self::Value | Self::RGB | Self::RGBA => None,
        }
    }
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum MathKind {
    Add,
    Power,
    Multiply,
    Lerp,
    Subtract,
    Divide,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Position {
    pub x: f64,
    pub y: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct View {
    pub x: f64,
    pub y: f64,
    pub zoom: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub node_id: String,
    pub channel: Socket,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Input {
    pub source: Option<Source>,
    pub fill: f32,
    #[serde(default)]
    pub invert: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct MathInputs {
    pub a: Input,
    pub b: Input,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alpha: Option<Input>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TextureInputs {
    pub texture: Input,
}

impl TextureInputs {
    fn validate(&self) -> Result<()> {
        if self.texture.fill != 0.0 || self.texture.invert {
            bail!("Invalid texture input");
        }
        Ok(())
    }
}

pub const POSTERIZE_LEVELS: std::ops::RangeInclusive<u8> = 2..=64;

fn default_radial_twist() -> f32 {
    100.0
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "lowercase")]
pub enum UvSettings {
    Radial {
        #[serde(default)]
        vertical: bool,
        #[serde(default = "default_radial_twist")]
        twist: f32,
    },
    #[serde(alias = "scale")]
    Transform(Transform),
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Transform {
    pub percent: f32,
    #[serde(default)]
    pub clamp: bool,
    // Files saved before 0.3.0 keep their exact repeat or clamp behavior.
    #[serde(default)]
    pub seamless: bool,
    #[serde(default)]
    pub rotation: f32,
    #[serde(default)]
    pub offset_x: f32,
    #[serde(default)]
    pub offset_y: f32,
}

impl Default for Transform {
    fn default() -> Self {
        Self {
            percent: 100.0,
            clamp: false,
            seamless: true,
            rotation: 0.0,
            offset_x: 0.0,
            offset_y: 0.0,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ShapeForm {
    #[default]
    Circle,
    Square,
    Line,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ShapeSettings {
    pub form: ShapeForm,
    pub size: f32,
    pub size_x: f32,
    pub size_y: f32,
    pub softness: f32,
    pub invert: bool,
    pub corners: u8,
    pub vertical: bool,
    pub thickness: f32,
}

impl Default for ShapeSettings {
    fn default() -> Self {
        Self {
            form: ShapeForm::Circle,
            size: 75.0,
            size_x: 100.0,
            size_y: 100.0,
            softness: 0.0,
            invert: false,
            corners: 0,
            vertical: false,
            thickness: 10.0,
        }
    }
}

impl ShapeSettings {
    fn validate(self) -> Result<()> {
        if !(0.0..=100.0).contains(&self.size) || !(0.0..=100.0).contains(&self.softness) {
            bail!("Shape size and softness must be between 0% and 100%");
        }
        if !(0.0..=200.0).contains(&self.size_x) || !(0.0..=200.0).contains(&self.size_y) {
            bail!("Shape X and Y sizes must be between 0% and 200%");
        }
        if self.corners != 0 && !(3..=64).contains(&self.corners) {
            bail!("Shape corners must be 0 (smooth) or between 3 and 64");
        }
        if !(0.0..=100.0).contains(&self.thickness) {
            bail!("Line thickness must be between 0% and 100%");
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Node {
    Image {
        id: String,
        path: String,
        position: Position,
        info: Info,
    },
    Math {
        id: String,
        op: MathKind,
        position: Position,
        inputs: MathInputs,
    },
    Uv {
        id: String,
        position: Position,
        inputs: TextureInputs,
        settings: UvSettings,
    },
    Posterize {
        id: String,
        position: Position,
        inputs: TextureInputs,
        levels: u8,
    },
    #[serde(rename = "oneMinus")]
    OneMinus {
        id: String,
        position: Position,
        inputs: TextureInputs,
        #[serde(default, rename = "invertAlpha")]
        invert_alpha: bool,
    },
    Split {
        id: String,
        position: Position,
        inputs: TextureInputs,
        channels: Vec<Socket>,
    },
    Combine {
        id: String,
        position: Position,
        inputs: OutputInputs,
        channels: Vec<Socket>,
    },
    #[serde(alias = "circle")]
    Shape {
        id: String,
        position: Position,
        #[serde(flatten)]
        settings: ShapeSettings,
    },
}

impl Node {
    pub fn id(&self) -> &str {
        match self {
            Self::Image { id, .. }
            | Self::Math { id, .. }
            | Self::Uv { id, .. }
            | Self::Posterize { id, .. }
            | Self::OneMinus { id, .. }
            | Self::Split { id, .. }
            | Self::Combine { id, .. }
            | Self::Shape { id, .. } => id,
        }
    }

    pub fn inputs(&self) -> impl Iterator<Item = &Input> {
        let inputs = match self {
            Self::Image { .. } | Self::Shape { .. } => [None; 4],
            Self::Math { inputs, .. } => [
                Some(&inputs.a),
                Some(&inputs.b),
                inputs.alpha.as_ref(),
                None,
            ],
            Self::Combine { inputs, .. } => inputs.channels().map(Some),
            Self::Uv { inputs, .. }
            | Self::Posterize { inputs, .. }
            | Self::OneMinus { inputs, .. }
            | Self::Split { inputs, .. } => [Some(&inputs.texture), None, None, None],
        };
        inputs.into_iter().flatten()
    }
}

fn validate_channels(channels: &[Socket]) -> Result<[bool; 4]> {
    if !(1..=4).contains(&channels.len()) {
        bail!("Choose between one and four channels");
    }
    let mut enabled = [false; 4];
    for channel in channels {
        let index = channel.channel().context("Expected R, G, B or A")?;
        if enabled[index] {
            bail!("A channel may only be selected once");
        }
        enabled[index] = true;
    }
    Ok(enabled)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct OutputInputs {
    pub r: Input,
    pub g: Input,
    pub b: Input,
    pub a: Input,
}

impl OutputInputs {
    pub fn channels(&self) -> [&Input; 4] {
        [&self.r, &self.g, &self.b, &self.a]
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Output {
    pub id: String,
    pub kind: OutputKind,
    pub position: Position,
    pub name: String,
    pub inputs: OutputInputs,
    pub export: ExportSettings,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OutputKind {
    Output,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    Png,
    Tga,
    Tif,
    Jpg,
    Exr,
}

impl Format {
    pub fn extension(self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Tga => "tga",
            Self::Tif => "tif",
            Self::Jpg => "jpg",
            Self::Exr => "exr",
        }
    }

    pub fn supports_depth(self, depth: u8) -> bool {
        match self {
            Self::Png | Self::Tif => matches!(depth, 8 | 16),
            Self::Tga | Self::Jpg => depth == 8,
            Self::Exr => matches!(depth, 16 | 32),
        }
    }
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Size {
    Original(OriginalSize),
    Fixed(u32),
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OriginalSize {
    Source,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSettings {
    pub format: Format,
    pub size: Size,
    pub bit_depth: u8,
    pub jpg_quality: u8,
    pub straight_alpha: bool,
    pub save_dir: String,
    pub also_copy: bool,
    pub copy_dir: String,
}

impl ExportSettings {
    pub fn validate(&self) -> Result<()> {
        if !self.format.supports_depth(self.bit_depth) {
            bail!("Bit depth is not supported for {}", self.format.extension());
        }
        if !matches!(self.jpg_quality, 80 | 90 | 95) {
            bail!("JPEG quality must be 80, 90 or 95");
        }
        if let Size::Fixed(edge) = self.size {
            if !matches!(edge, 256 | 512 | 1024 | 2048 | 4096) {
                bail!("Unsupported output size: {edge}");
            }
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Project {
    pub version: u8,
    pub nodes: Vec<Node>,
    pub outputs: Vec<Output>,
    pub view: View,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub library: Vec<String>,
}

impl Project {
    pub fn ordered_nodes(&self) -> Result<Vec<&Node>> {
        let mut sources = HashMap::new();
        let mut ids = HashSet::new();
        for (index, node) in self.nodes.iter().enumerate() {
            if node.id().is_empty() || !ids.insert(node.id()) {
                bail!("Duplicate or empty node id: {}", node.id());
            }
            sources.insert(node.id(), index);
            let position = match node {
                Node::Image { path, position, .. } => {
                    if path.is_empty() {
                        bail!("Image path is empty");
                    }
                    position
                }
                Node::Math {
                    op,
                    position,
                    inputs,
                    ..
                } => {
                    if (inputs.alpha.is_some()) != (*op == MathKind::Lerp) {
                        bail!("Invalid math inputs");
                    }
                    position
                }
                Node::Uv {
                    settings,
                    inputs,
                    position,
                    ..
                } => {
                    if let UvSettings::Transform(settings) = settings {
                        if !(1.0..=1000.0).contains(&settings.percent) {
                            bail!("Transform size must be between 1% and 1000%");
                        }
                        if !settings.rotation.is_finite()
                            || !(-1000.0..=1000.0).contains(&settings.offset_x)
                            || !(-1000.0..=1000.0).contains(&settings.offset_y)
                        {
                            bail!("Invalid Transform rotation or offset");
                        }
                    } else if let UvSettings::Radial { twist, .. } = settings {
                        if !(100.0..=300.0).contains(twist) {
                            bail!("Radial twist must be between 100% and 300%");
                        }
                    }
                    inputs.validate()?;
                    position
                }
                Node::Posterize {
                    inputs,
                    levels,
                    position,
                    ..
                } => {
                    if !POSTERIZE_LEVELS.contains(levels) {
                        bail!("Posterize levels must be between 2 and 64");
                    }
                    inputs.validate()?;
                    position
                }
                Node::OneMinus {
                    inputs, position, ..
                } => {
                    inputs.validate()?;
                    position
                }
                Node::Split {
                    inputs,
                    channels,
                    position,
                    ..
                } => {
                    validate_channels(channels)?;
                    inputs.validate()?;
                    position
                }
                Node::Combine {
                    inputs,
                    channels,
                    position,
                    ..
                } => {
                    let enabled = validate_channels(channels)?;
                    for (index, input) in inputs.channels().iter().enumerate() {
                        if !(0.0..=1.0).contains(&input.fill) {
                            bail!("Combine fill must be between 0 and 1");
                        }
                        let default = if index == 3 { 1.0 } else { 0.0 };
                        if !enabled[index]
                            && (input.source.is_some() || input.invert || input.fill != default)
                        {
                            bail!("Hidden Combine channels must use their default fill");
                        }
                    }
                    position
                }
                Node::Shape {
                    settings, position, ..
                } => {
                    settings.validate()?;
                    position
                }
            };
            if !position.x.is_finite() || !position.y.is_finite() {
                bail!("Invalid node position");
            }
        }
        let check_source = |source: &Source, target: Option<&Node>| -> Result<usize> {
            let index = *sources
                .get(source.node_id.as_str())
                .with_context(|| format!("Unknown source node: {}", source.node_id))?;
            let texture_input = matches!(
                target,
                Some(
                    Node::Uv { .. }
                        | Node::Posterize { .. }
                        | Node::OneMinus { .. }
                        | Node::Split { .. }
                )
            );
            let valid = match &self.nodes[index] {
                Node::Split { channels, .. } => channels.contains(&source.channel),
                Node::Image { .. }
                | Node::Uv { .. }
                | Node::Posterize { .. }
                | Node::OneMinus { .. }
                | Node::Combine { .. } => {
                    source.channel.channel().is_some()
                        || (texture_input && source.channel == Socket::RGBA)
                        || (texture_input
                            && source.channel == Socket::RGB
                            && matches!(self.nodes[index], Node::Image { .. }))
                }
                Node::Math { .. } | Node::Shape { .. } => source.channel == Socket::Value,
            };
            if !valid {
                bail!("Invalid source socket on {}", source.node_id);
            }
            Ok(index)
        };
        for output in &self.outputs {
            if output.id.is_empty() || !ids.insert(&output.id) {
                bail!("Duplicate or empty output id: {}", output.id);
            }
            if !output.position.x.is_finite() || !output.position.y.is_finite() {
                bail!("Invalid output position");
            }
            output.export.validate()?;
            for input in output.inputs.channels() {
                if !(0.0..=1.0).contains(&input.fill) {
                    bail!("Output fill must be between 0 and 1");
                }
                if let Some(source) = &input.source {
                    check_source(source, None)?;
                }
            }
        }
        let mut incoming = vec![0usize; self.nodes.len()];
        let mut targets = vec![Vec::new(); self.nodes.len()];
        for (target, node) in self.nodes.iter().enumerate() {
            for input in node.inputs() {
                if !input.fill.is_finite() {
                    bail!("Input constants must be finite");
                }
                if let Some(source) = &input.source {
                    let source = check_source(source, Some(node))?;
                    incoming[target] += 1;
                    targets[source].push(target);
                }
            }
        }
        let mut queue: VecDeque<_> = (0..self.nodes.len())
            .filter(|&i| incoming[i] == 0)
            .collect();
        let mut ordered = Vec::with_capacity(self.nodes.len());
        while let Some(index) = queue.pop_front() {
            ordered.push(&self.nodes[index]);
            for &target in &targets[index] {
                incoming[target] -= 1;
                if incoming[target] == 0 {
                    queue.push_back(target);
                }
            }
        }
        if ordered.len() != self.nodes.len() {
            bail!("The graph contains a cycle");
        }
        Ok(ordered)
    }

    fn validate(&self) -> Result<()> {
        if self.version != 1 {
            bail!("Unsupported project version: {}", self.version);
        }
        if !self.view.x.is_finite()
            || !self.view.y.is_finite()
            || !(0.25..=2.0).contains(&self.view.zoom)
        {
            bail!("Invalid graph viewport");
        }
        self.ordered_nodes()?;
        Ok(())
    }

    fn transform_paths(&mut self, transform: impl Fn(&str) -> String) {
        for node in &mut self.nodes {
            if let Node::Image { path, .. } = node {
                *path = transform(path);
            }
        }
        for output in &mut self.outputs {
            for path in [&mut output.export.save_dir, &mut output.export.copy_dir] {
                if !path.is_empty() {
                    *path = transform(path);
                }
            }
        }
        for path in &mut self.library {
            *path = transform(path);
        }
    }
}

fn base_dir(path: &Path) -> Result<PathBuf> {
    let dir = path.parent().context("Project has no parent folder")?;
    dunce::canonicalize(dir)
        .with_context(|| format!("Cannot open project folder {}", dir.display()))
}

fn normalized(path: &Path) -> PathBuf {
    let absolute = std::path::absolute(path).unwrap_or_else(|_| path.to_owned());
    for ancestor in absolute.ancestors() {
        if let Ok(canonical) = dunce::canonicalize(ancestor) {
            if let Ok(relative) = absolute.strip_prefix(ancestor) {
                return if relative.as_os_str().is_empty() {
                    canonical
                } else {
                    canonical.join(relative)
                };
            }
        }
    }
    absolute
}

const MAX_PROJECT_BYTES: u64 = 16 * 1024 * 1024;

pub fn load(path: &Path) -> Result<Project> {
    let file = fs::File::open(path).with_context(|| format!("Cannot open {}", path.display()))?;
    let mut bytes = Vec::new();
    file.take(MAX_PROJECT_BYTES + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_PROJECT_BYTES {
        bail!("Project exceeds 16 MiB");
    }
    let bytes = bytes.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(&bytes);
    let mut project: Project = serde_json::from_slice(bytes).context("Cannot read project JSON")?;
    project.validate()?;
    let base = base_dir(path)?;
    project.transform_paths(|path| {
        let path = Path::new(path);
        let resolved = if path.is_absolute() {
            path.to_owned()
        } else {
            base.join(path)
        };
        normalized(&resolved).to_string_lossy().into_owned()
    });
    Ok(project)
}

pub fn save(path: &Path, mut project: Project, overwrite: bool) -> Result<()> {
    project.validate()?;
    let base = base_dir(path)?;
    project.transform_paths(|path| {
        let path = Path::new(path);
        let absolute = normalized(&if path.is_absolute() {
            path.to_owned()
        } else {
            base.join(path)
        });
        let saved = if absolute.components().next() == base.components().next() {
            pathdiff::diff_paths(&absolute, &base).unwrap_or(absolute)
        } else {
            absolute
        };
        let saved = if saved.as_os_str().is_empty() {
            PathBuf::from(".")
        } else {
            saved
        };
        if saved.is_absolute() {
            saved.to_string_lossy().into_owned()
        } else {
            saved.to_string_lossy().replace('\\', "/")
        }
    });
    let mut file = tempfile::NamedTempFile::new_in(&base)?;
    serde_json::to_writer_pretty(&mut file, &project)?;
    file.write_all(b"\n")?;
    if file.as_file().metadata()?.len() > MAX_PROJECT_BYTES {
        bail!("Project exceeds 16 MiB");
    }
    file.as_file().sync_all()?;
    if overwrite {
        file.persist(path)
            .with_context(|| format!("Cannot replace {}", path.display()))?;
    } else {
        file.persist_noclobber(path)
            .with_context(|| format!("Cannot create project {}", path.display()))?;
    }
    Ok(())
}

fn copy_publish(from: &Path, to: &Path) -> Result<()> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows::core::PCWSTR;
        use windows::Win32::Storage::FileSystem::{MoveFileExW, MOVE_FILE_FLAGS};

        let encoded = |path: &Path| path.as_os_str().encode_wide().chain([0]).collect::<Vec<_>>();
        let source = encoded(from);
        let destination = encoded(to);
        // Both paths are on the same volume. With no flags the move fails if the destination exists.
        unsafe {
            MoveFileExW(
                PCWSTR(source.as_ptr()),
                PCWSTR(destination.as_ptr()),
                MOVE_FILE_FLAGS(0),
            )?;
        }
    }
    #[cfg(not(windows))]
    {
        if to.exists() {
            bail!("Project copy already exists: {}", to.display());
        }
        fs::rename(from, to)?;
    }
    Ok(())
}

pub fn save_copy(parent: &Path, name: &str, mut project: Project) -> Result<PathBuf> {
    project.validate()?;
    let parent = dunce::canonicalize(parent).context("Cannot open the project copy destination")?;
    let name: String = name.chars().filter(|ch| !ch.is_control() && !r#"<>:"/\|?*"#.contains(*ch))
        .take(80).collect();
    let name = name.trim().trim_end_matches('.');
    let name = if name.is_empty() { "Untitled" } else { name };
    let stage = tempfile::Builder::new().prefix(".channel-packer-").tempdir_in(&parent)?;
    let mut copied_sources = HashMap::<PathBuf, String>::new();
    let mut paths = HashMap::new();

    let sources = project.nodes.iter().filter_map(|node| match node {
        Node::Image { path, .. } => Some(path),
        _ => None,
    }).chain(project.library.iter());
    for path in sources {
        if paths.contains_key(path) {
            continue;
        }
        let source = dunce::canonicalize(path)
            .with_context(|| format!("Cannot find the source texture {path}"))?;
        let relative = if let Some(existing) = copied_sources.get(&source) {
            existing.clone()
        } else {
            if !source.is_file() {
                bail!("Not an image file: {path}");
            }
            let filename = Path::new(path).file_name().context("Source texture has no filename")?;
            let relative = PathBuf::from("assets").join(format!("{:04}", copied_sources.len() + 1)).join(filename);
            let destination = stage.path().join(&relative);
            fs::create_dir_all(destination.parent().context("Invalid asset path")?)?;
            let mut input = fs::File::open(&source).with_context(|| format!("Cannot open the source texture {path}"))?;
            let mut output = fs::File::create_new(&destination)?;
            std::io::copy(&mut input, &mut output).with_context(|| format!("Cannot copy {path}"))?;
            output.sync_all()?;
            let relative = relative.to_string_lossy().replace('\\', "/");
            copied_sources.insert(source, relative.clone());
            relative
        };
        paths.insert(path.clone(), relative);
    }

    project.transform_paths(|path| paths.get(path).cloned().unwrap_or_else(|| path.to_owned()));
    for output in &mut project.outputs {
        output.export.save_dir = "Packed".into();
        output.export.copy_dir.clear();
        output.export.also_copy = false;
    }
    let project_file = "Project.cpk";
    save(&stage.path().join(project_file), project, false)?;
    for index in 1..=999 {
        let folder = if index == 1 { format!("{name} - Copy") } else { format!("{name} - Copy {index}") };
        let destination = parent.join(folder);
        if destination.exists() {
            continue;
        }
        match copy_publish(stage.path(), &destination) {
            Ok(()) => {
                let _ = stage.keep();
                return Ok(destination.join(project_file));
            }
            Err(_) if destination.exists() => continue,
            Err(error) => return Err(error).context("Cannot move the complete project copy into place"),
        }
    }
    bail!("Too many project copies with the same name in the destination");
}
