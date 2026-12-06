use crate::image_io::{self, Extent, ImageData, Plane};
use crate::project::{Input, Layout, MathKind, Node, Output, Project, Size, Socket, Source};
use crate::spatial;
use anyhow::{Context, Result};
use rayon::prelude::*;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

pub fn math(op: MathKind, a: f32, b: f32, alpha: f32) -> f32 {
    let value = match op {
        MathKind::Add => a + b,
        MathKind::Power if b == 0.0 => 1.0,
        MathKind::Power if a == 0.0 => 0.0,
        MathKind::Power => a.abs().powf(b),
        MathKind::Multiply => a * b,
        MathKind::Lerp if alpha == 0.0 => a,
        MathKind::Lerp if alpha == 1.0 => b,
        MathKind::Lerp => (1.0 - alpha) * a + alpha * b,
        MathKind::Subtract => a - b,
        MathKind::Divide => a / if b < 0.0 { b.min(-1e-5) } else { b.max(1e-5) },
    };
    if value.is_nan() {
        0.0
    } else {
        value.clamp(-f32::MAX, f32::MAX)
    }
}

fn posterize(value: f32, levels: u8) -> f32 {
    if value.is_nan() {
        return 0.0;
    }
    let count = f32::from(levels);
    let last = count - 1.0;
    (value.clamp(0.0, 1.0) * count).floor().min(last) / last
}

pub struct Packed {
    pub extent: Extent,
    pub pixels: Vec<[f32; 4]>,
}

const CHANNELS: [Socket; 5] = [Socket::R, Socket::G, Socket::B, Socket::A, Socket::Value];
type Key<'a> = (&'a str, Socket);
type Nodes<'a> = HashMap<&'a str, &'a Node>;
type Images<'a> = HashMap<&'a str, Arc<ImageData>>;

fn source_key(source: &Source) -> Key<'_> {
    (source.node_id.as_str(), source.channel)
}

fn texture_key(input: &Input, channel: Socket) -> Option<Key<'_>> {
    let (id, socket) = source_key(input.source.as_ref()?);
    Some((
        id,
        if matches!(socket, Socket::RGB | Socket::RGBA) {
            channel
        } else {
            socket
        },
    ))
}

#[derive(Clone, Copy)]
struct Port<'a> {
    key: Option<Key<'a>>,
    fill: f32,
    invert: bool,
}

impl<'a> From<&'a Input> for Port<'a> {
    fn from(input: &'a Input) -> Self {
        Self {
            key: input.source.as_ref().map(source_key),
            fill: input.fill,
            invert: input.invert,
        }
    }
}

fn one_minus_port(input: &Input, channel: Socket, invert_alpha: bool) -> Port<'_> {
    let source = input.source.as_ref().map(|source| source.channel);
    if source == Some(Socket::RGB) && channel == Socket::A {
        return Port { key: None, fill: 1.0, invert: false };
    }
    Port {
        key: texture_key(input, channel),
        fill: 0.0,
        invert: source.is_some() && (source != Some(Socket::RGBA) || channel != Socket::A || invert_alpha),
    }
}

#[derive(Clone, Copy, Hash, PartialEq, Eq)]
enum Raster<'a> {
    Image(&'a str, usize),
    Computed(Key<'a>),
}

fn raster_for<'a>(key: Key<'a>, nodes: &Nodes<'a>, images: &Images<'a>) -> Raster<'a> {
    if let Node::Image { path, .. } = nodes[key.0] {
        let channel = key.1.channel().expect("validated image channel");
        let gray = matches!(
            images[path.as_str()].info.layout,
            Layout::GRAY | Layout::GRAYA
        );
        Raster::Image(path, if gray && channel < 3 { 0 } else { channel })
    } else {
        Raster::Computed(key)
    }
}

#[derive(Clone, Copy)]
enum Read {
    Fill(f32),
    Plane(usize),
    Register(usize),
}

#[derive(Clone, Copy)]
struct Operand {
    read: Read,
    invert: bool,
}

impl Operand {
    fn value(self, pixel: usize, planes: &[Plane], registers: &[f32]) -> f32 {
        let value = match self.read {
            Read::Fill(v) => v,
            Read::Plane(i) => planes[i].value(pixel),
            Read::Register(i) => registers[i],
        };
        if self.invert {
            1.0 - value
        } else {
            value
        }
    }
}

enum Instruction {
    Math(MathKind, [Operand; 3]),
    Read(Operand),
    Warp(spatial::Warp, usize),
    Posterize(Operand, u8),
    Mask(spatial::Mask),
}

struct Plan<'a, const N: usize> {
    planes: Vec<Raster<'a>>,
    steps: Vec<Instruction>,
    ports: [Operand; N],
}

impl<const N: usize> Plan<'_, N> {
    fn render<T: Copy + Send + Sync>(
        &self,
        planes: &[Plane],
        extent: Extent,
        count: usize,
        initial: T,
        pixel_value: impl Fn([f32; N]) -> T + Sync,
    ) -> Result<Vec<T>> {
        let mut pixels = Vec::new();
        pixels
            .try_reserve_exact(count)
            .context("Not enough memory to evaluate the graph")?;
        pixels.resize(count, initial);
        pixels.par_chunks_mut(4096).enumerate().for_each_init(
            || vec![0.0; self.steps.len()],
            |registers, (chunk, values)| {
                for (offset, target) in values.iter_mut().enumerate() {
                    let pixel = chunk * 4096 + offset;
                    for (register, instruction) in self.steps.iter().enumerate() {
                        registers[register] = match *instruction {
                            Instruction::Math(op, operands) => {
                                let [a, b, alpha] =
                                    operands.map(|arg| arg.value(pixel, planes, registers));
                                math(op, a, b, alpha)
                            }
                            Instruction::Warp(warp, plane) => {
                                warp.sample(&planes[plane], pixel, extent)
                            }
                            Instruction::Read(input) => input.value(pixel, planes, registers),
                            Instruction::Posterize(input, levels) => {
                                posterize(input.value(pixel, planes, registers), levels)
                            }
                            Instruction::Mask(mask) => mask.sample(pixel, extent),
                        };
                    }
                    *target =
                        pixel_value(self.ports.map(|arg| arg.value(pixel, planes, registers)));
                }
            },
        );
        Ok(pixels)
    }
}

fn operand(port: Port<'_>, resolved: &HashMap<Key<'_>, Read>) -> Operand {
    Operand {
        read: port.key.map_or(Read::Fill(port.fill), |key| resolved[&key]),
        invert: port.invert,
    }
}

// A UV lookup samples the upstream raster. Pointwise parts between those
// lookups are fused, including the final pass that writes RGBA.
fn compile<'a, const N: usize>(
    ports: [Port<'a>; N],
    nodes: &Nodes<'a>,
    images: &Images<'a>,
    ready: &HashSet<Key<'a>>,
) -> Plan<'a, N> {
    let mut resolved = HashMap::new();
    let mut steps = Vec::new();
    let mut planes = Vec::new();
    let mut indices = HashMap::new();
    let mut plane_index = |key| {
        let raster = raster_for(key, nodes, images);
        *indices.entry(raster).or_insert_with(|| {
            let index = planes.len();
            planes.push(raster);
            index
        })
    };
    let mut stack: Vec<_> = ports
        .iter()
        .filter_map(|port| port.key.map(|key| (key, false)))
        .collect();
    while let Some((key, finish)) = stack.pop() {
        if resolved.contains_key(&key) {
            continue;
        }
        let node = nodes[key.0];
        if matches!(node, Node::Image { .. }) || ready.contains(&key) {
            resolved.insert(key, Read::Plane(plane_index(key)));
            continue;
        }
        let step = match node {
            Node::Math { op, inputs, .. } => {
                let ports = [&inputs.a, &inputs.b].map(Port::from);
                let alpha = inputs.alpha.as_ref().map(Port::from).unwrap_or(Port {
                    key: None,
                    fill: 0.0,
                    invert: false,
                });
                let ports = [ports[0], ports[1], alpha];
                if !finish {
                    stack.push((key, true));
                    stack.extend(
                        ports
                            .iter()
                            .filter_map(|arg| arg.key.map(|key| (key, false))),
                    );
                    continue;
                }
                Instruction::Math(*op, ports.map(|arg| operand(arg, &resolved)))
            }
            Node::Uv {
                inputs, settings, ..
            } => {
                let Some(source) = texture_key(&inputs.texture, key.1) else {
                    resolved.insert(key, Read::Fill(0.0));
                    continue;
                };
                Instruction::Warp((*settings).into(), plane_index(source))
            }
            Node::OneMinus { inputs, invert_alpha, .. } => {
                let port = one_minus_port(&inputs.texture, key.1, *invert_alpha);
                if let Some(source) = port.key {
                    if !finish {
                        stack.push((key, true));
                        stack.push((source, false));
                        continue;
                    }
                }
                Instruction::Read(operand(port, &resolved))
            }
            Node::Posterize { inputs, levels, .. } => {
                let Some(source) = texture_key(&inputs.texture, key.1) else {
                    resolved.insert(key, Read::Fill(0.0));
                    continue;
                };
                if !finish {
                    stack.push((key, true));
                    stack.push((source, false));
                    continue;
                }
                Instruction::Posterize(
                    Operand {
                        read: resolved[&source],
                        invert: false,
                    },
                    *levels,
                )
            }
            Node::Shape { settings, .. } => Instruction::Mask((*settings).into()),
            Node::Image { .. } => unreachable!(),
        };
        resolved.insert(key, Read::Register(steps.len()));
        steps.push(step);
    }
    Plan {
        planes,
        steps,
        ports: ports.map(|arg| operand(arg, &resolved)),
    }
}

fn sampled_rasters<'a>(ports: &[Port<'a>], nodes: &Nodes<'a>) -> HashSet<Key<'a>> {
    let mut required = HashSet::new();
    let mut visited = HashSet::new();
    let mut stack: Vec<_> = ports.iter().filter_map(|port| port.key).collect();
    while let Some(key) = stack.pop() {
        if !visited.insert(key) {
            continue;
        }
        match nodes[key.0] {
            Node::Uv { inputs, .. } => {
                if let Some(source) = texture_key(&inputs.texture, key.1) {
                    if !matches!(nodes[source.0], Node::Image { .. }) {
                        required.insert(source);
                    }
                    stack.push(source);
                }
            }
            Node::Posterize { inputs, .. } => stack.extend(texture_key(&inputs.texture, key.1)),
            Node::OneMinus { inputs, invert_alpha, .. } => {
                stack.extend(one_minus_port(&inputs.texture, key.1, *invert_alpha).key);
            }
            node => stack.extend(
                node.inputs()
                    .filter_map(|input| input.source.as_ref().map(source_key)),
            ),
        }
    }
    required
}

struct PlaneCache<'a> {
    extent: Extent,
    reads_left: HashMap<Raster<'a>, usize>,
    planes: HashMap<Raster<'a>, Plane>,
}

impl<'a> PlaneCache<'a> {
    fn bind(&mut self, keys: &[Raster<'a>], images: &Images<'a>) -> Result<Vec<Plane>> {
        keys.iter()
            .map(|&key| {
                if let std::collections::hash_map::Entry::Vacant(slot) = self.planes.entry(key) {
                    let Raster::Image(path, channel) = key else {
                        anyhow::bail!("A sampled node was not evaluated before its consumer");
                    };
                    let image = &images[path];
                    slot.insert(image_io::resize(
                        &image.planes[channel],
                        image.extent(),
                        self.extent,
                    )?);
                }
                let left = self.reads_left.get_mut(&key).expect("planned read");
                *left -= 1;
                if *left == 0 {
                    Ok(self.planes.remove(&key).expect("cached raster"))
                } else {
                    Ok(self.planes[&key].clone())
                }
            })
            .collect()
    }
}

fn reachable<'a>(ordered: &[&'a Node], output: &'a Output) -> HashSet<&'a str> {
    let mut used = HashSet::new();
    for input in output.inputs.channels() {
        if let Some(source) = &input.source {
            used.insert(source.node_id.as_str());
        }
    }
    for node in ordered.iter().rev() {
        if !used.contains(node.id()) {
            continue;
        }
        for input in node.inputs() {
            if let Some(source) = &input.source {
                used.insert(&source.node_id);
            }
        }
    }
    used
}

pub fn source_paths<'a>(ordered: &[&'a Node], output: &'a Output) -> Vec<&'a str> {
    let used = reachable(ordered, output);
    ordered
        .iter()
        .filter_map(move |node| match node {
            Node::Image { id, path, .. } if used.contains(id.as_str()) => Some(path.as_str()),
            _ => None,
        })
        .collect()
}

pub fn pack(
    project: &Project,
    output: &Output,
    load: impl Fn(&str) -> Result<Arc<ImageData>>,
) -> Result<Packed> {
    output.export.validate()?;
    let ordered = project.ordered_nodes()?;
    let used = reachable(&ordered, output);

    let mut decoded = HashMap::new();
    for &node in &ordered {
        if !used.contains(node.id()) {
            continue;
        }
        if let Node::Image { path, .. } = node {
            if !decoded.contains_key(path.as_str()) {
                decoded.insert(path.as_str(), load(path)?);
            }
        }
    }
    let extent = match output.export.size {
        Size::Fixed(edge) => (edge, edge),
        Size::Original(_) => decoded
            .values()
            .map(|img| img.extent())
            .max_by_key(|&(w, h)| (u64::from(w) * u64::from(h), w, h))
            .unwrap_or((1024, 1024)),
    };
    let count = image_io::count(extent)?;

    let nodes: Nodes<'_> = ordered.iter().map(|&node| (node.id(), node)).collect();
    let outputs = output.inputs.channels().map(Port::from);
    let sampled = sampled_rasters(&outputs, &nodes);
    let mut ready = HashSet::new();
    let mut stages = Vec::new();
    for node in ordered {
        for channel in CHANNELS {
            let key = (node.id(), channel);
            if sampled.contains(&key) {
                let port = Port {
                    key: Some(key),
                    fill: 0.0,
                    invert: false,
                };
                stages.push((key, compile([port], &nodes, &decoded, &ready)));
                ready.insert(key);
            }
        }
    }
    let final_pass = compile(outputs, &nodes, &decoded, &ready);
    let mut cache = PlaneCache {
        extent,
        reads_left: HashMap::new(),
        planes: HashMap::new(),
    };
    for &raster in stages
        .iter()
        .flat_map(|(_, plan)| &plan.planes)
        .chain(&final_pass.planes)
    {
        *cache.reads_left.entry(raster).or_insert(0) += 1;
    }
    for (key, stage) in stages {
        let planes = cache.bind(&stage.planes, &decoded)?;
        let samples = stage.render(&planes, extent, count, 0.0, |[value]| value)?;
        let raster = Raster::Computed(key);
        if cache.reads_left.contains_key(&raster) {
            cache.planes.insert(raster, Plane::samples(samples));
        }
    }

    let planes = cache.bind(&final_pass.planes, &decoded)?;
    let pixels = final_pass.render(&planes, extent, count, [0.0; 4], |mut value| {
        if !output.export.straight_alpha {
            let alpha = value[3];
            for channel in &mut value[..3] {
                *channel *= alpha;
            }
        }
        value
    })?;
    Ok(Packed { extent, pixels })
}
