import { Icon } from '../components/Icon';
import { EditField } from '../components/EditField';
import { editFormat, extentFor, formatOptions, outputPaths, sourceLabel, warnsJpeg } from '../state/model';
import type { ExportSettings, Format, OutputNode } from '../state/model';
import { useEditor } from '../state/store';
import { DelayedHelp } from '../components/DelayedHelp';
import { Resettable } from '../components/Resettable';
import { AlphaGuide } from '../components/AlphaGuide';

const sizes = [256, 512, 1024, 2048, 4096] as const;

export function ExportPanel({ exporting, onExport, onFolder }: {
  exporting: boolean; onExport: (id: string) => void; onFolder: (node: OutputNode, copy: boolean) => void;
}) {
  const active = useEditor((state) => state.active);
  const nodes = useEditor((state) => state.graph.nodes);
  const assets = useEditor((state) => state.assets);
  const output = nodes.find((node) => node.id === active);
  const patch = useEditor((state) => state.patchOutput);
  if (output?.kind !== 'output') {
    return <section className="export-panel"><h2 className="section-title">Export</h2>
      <p className="muted">Select an Output node</p></section>;
  }
  const settings = output.export;
  const set = (change: Partial<ExportSettings>) =>
    patch(output.id, (node) => ({ ...node, export: { ...node.export, ...change } }));
  const [width, height] = extentFor(output, nodes, assets, true);
  const sourceSize = width === height ? String(width) : width + '×' + height;
  const paths = outputPaths(output);
  const alpha = output.inputs.a;
  const alphaName = alpha.source ? sourceLabel(nodes, alpha.source) :
    'fill ' + (alpha.invert ? 1 - alpha.fill : alpha.fill).toFixed(2);
  const valid = output.name.trim() !== '' && settings.saveDir.trim() !== '' &&
    (!settings.alsoCopy || settings.copyDir.trim() !== '');

  return <section className="export-panel" key={output.id}>
    <h2 className="section-title">Export</h2>
    <label className="field">File name
      <EditField className="mono" value={output.name} onCommit={(name) => patch(output.id, (node) => ({ ...node, name }))} />
    </label>
    <div className="field">Format
      <div className="format-options" role="group" aria-label="Format">
        {(Object.keys(formatOptions) as Format[]).map((format) => <button key={format}
          className={'btn segment' + (format === settings.format ? ' segment-active' : '')}
          aria-pressed={format === settings.format} onClick={() =>
            patch(output.id, (node) => format === node.export.format ? node : { ...node, export: editFormat(node.export, format) })}>
          {formatOptions[format].label}
        </button>)}
      </div>
    </div>
    {warnsJpeg(output) && <div className="field-warning warning" role="status"><Icon name="warning" />
      <span>JPEG saves RGB only. Channel A ({alphaName}) {settings.straightAlpha ? 'will be omitted' : 'darkens RGB before export'}.
        Choose PNG to keep the alpha channel.</span></div>}
    <div className="two-fields">
      <Resettable label="Export size" changed={settings.size !== 'source'} onReset={() => set({ size: 'source' })}>
        <label className="field">Size
          <select className="field-select" value={settings.size} onChange={(event) =>
            set({ size: event.currentTarget.value === 'source' ? 'source' : Number(event.currentTarget.value) as typeof sizes[number] })}>
            <option value="source">Source ({sourceSize})</option>
            {sizes.map((size) => <option key={size} value={size}>{size}</option>)}
          </select>
        </label>
      </Resettable>
      {settings.format === 'jpg' ?
        <Resettable label="JPEG quality" changed={settings.jpgQuality !== 95} onReset={() => set({ jpgQuality: 95 })}>
          <label className="field">Quality
            <select className="field-select" value={settings.jpgQuality} onChange={(event) =>
              set({ jpgQuality: Number(event.currentTarget.value) as ExportSettings['jpgQuality'] })}>
              {[95, 90, 80].map((quality) => <option key={quality} value={quality}>Quality {quality}</option>)}
            </select>
          </label>
        </Resettable> :
        <Resettable label="Bit depth" changed={settings.bitDepth !== formatOptions[settings.format].depths[0]}
          onReset={() => set({ bitDepth: formatOptions[settings.format].depths[0] })}>
          <label className="field">Bit depth
            <select className="field-select" value={settings.bitDepth} onChange={(event) =>
              set({ bitDepth: Number(event.currentTarget.value) as ExportSettings['bitDepth'] })}>
              {formatOptions[settings.format].depths.map((depth) => <option key={depth} value={depth}>{depth} bit
                {settings.format === 'exr' ? depth === 16 ? ' half' : ' float' : ''}</option>)}
            </select>
          </label>
        </Resettable>}
    </div>
    <div className="field">
      <label htmlFor="save-dir">Save to</label>
      <div className="folder-field">
        <EditField id="save-dir" className="mono" value={settings.saveDir} onCommit={(saveDir) => set({ saveDir })} />
        <button className="btn folder-btn" aria-label="Browse for folder" onClick={() => onFolder(output, false)}><Icon name="folder" /></button>
      </div>
    </div>
    <Resettable label="Second export copy" changed={settings.alsoCopy} onReset={() => set({ alsoCopy: false })}>
      <label className="check-field"><input type="checkbox" checked={settings.alsoCopy} onChange={(event) => set({ alsoCopy: event.currentTarget.checked })} />
        Also save a copy to
      </label>
    </Resettable>
    {settings.alsoCopy && <div className="folder-field">
      <EditField label="Second save folder" className="mono" value={settings.copyDir} onCommit={(copyDir) => set({ copyDir })} />
      <button className="btn folder-btn" aria-label="Browse for second folder" onClick={() => onFolder(output, true)}><Icon name="folder" /></button>
    </div>}
    <DelayedHelp heading="Straight alpha"
      text={settings.format === 'jpg'
        ? 'JPEG saves RGB only. On keeps the full color. Off multiplies RGB by the graph alpha before saving.'
        : 'On keeps the full RGB color. Off stores RGB multiplied by the alpha. Both store the same alpha mask.'}
      illustration={<AlphaGuide />}>
      {(description) => <Resettable label="Straight alpha" changed={!settings.straightAlpha} onReset={() => set({ straightAlpha: true })}>
        <label className="check-field"><input type="checkbox" checked={settings.straightAlpha}
          aria-describedby={description} onChange={(event) => set({ straightAlpha: event.currentTarget.checked })} />Straight alpha
        </label>
      </Resettable>}
    </DelayedHelp>
    <div className="destination mono" aria-label="Destination preview">
      {paths.length ? paths.map((path, i) => <div key={i}>→ {path}</div>) : <div>Choose a save folder</div>}
    </div>
    <button className="btn primary export-button" disabled={exporting || !valid} onClick={() => onExport(output.id)}>
      {exporting ? 'Exporting…' : 'Export ' + output.name + '.' + settings.format}
    </button>
  </section>;
}
