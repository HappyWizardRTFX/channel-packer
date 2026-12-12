import { Icon } from '../components/Icon';
import { EditField } from '../components/EditField';
import { editFormat, extentFor, formatOptions, outputPaths, pathKey, sourceLabel, warnsJpeg } from '../state/model';
import type { ExportSettings, Format, OutputNode } from '../state/model';
import { isSaveFolder } from '../state/settings';
import { useEditor } from '../state/store';
import { DelayedHelp } from '../components/DelayedHelp';
import { Resettable } from '../components/Resettable';
import { AlphaGuide } from '../components/AlphaGuide';

const sizes = [256, 512, 1024, 2048, 4096] as const;

export function ExportPanel({ exporting, onExport, onFolder, onDefault, onAdd }: {
  exporting: boolean; onExport: (all: boolean) => void; onFolder: (node: OutputNode, copy: boolean) => void;
  onDefault: (folder: string) => void; onAdd: () => void;
}) {
  const exportId = useEditor((state) => state.exportId);
  const defaultDir = useEditor((state) => state.defaultSaveDir);
  const nodes = useEditor((state) => state.graph.nodes);
  const assets = useEditor((state) => state.assets);
  const outputs = nodes.filter((node) => node.kind === 'output');
  const output = outputs.find((node) => node.id === exportId);
  const patch = useEditor((state) => state.patchOutput);
  if (!output) {
    return <section className="export-panel"><h2 className="section-title">Export</h2>
      <button className="btn primary" onClick={onAdd}>+ Add Output</button></section>;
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
  const isDefault = !!defaultDir && pathKey(defaultDir).replace(/\/+$/, '') === pathKey(settings.saveDir).replace(/\/+$/, '');
  const file = output.name + '.' + settings.format;
  const fillsOnly = Object.values(output.inputs).every((input) => !input.source);

  return <>
    <div className="quick-export">
      <div className="export-target">
        <h2 className="section-title">Export</h2>
        {outputs.length > 1 ?
          <select className="field-select mono" value={output.id} aria-label="Export output" title={paths[0] || file}
            onChange={(event) => useEditor.getState().select([event.currentTarget.value], [])}>
            {outputs.map((node) => <option key={node.id} value={node.id}>{node.name}.{node.export.format}</option>)}
          </select> : <span className="mono" title={paths[0] || file}>{file}</span>}
      </div>
      <div className="export-actions">
        <button className="btn primary export-button" disabled={exporting} onClick={() => onExport(false)}
          aria-keyshortcuts="Control+E" title={paths[0] || 'Choose a folder and export ' + file}>
          <Icon name="arrow" /> {exporting ? 'Exporting…' : 'Quick Export'} <kbd>Ctrl+E</kbd>
        </button>
        {outputs.length > 1 && <button className="btn export-all" disabled={exporting} onClick={() => onExport(true)}
          aria-keyshortcuts="Control+Shift+E" title="Export all outputs (Ctrl+Shift+E)">All ({outputs.length})</button>}
      </div>
      {fillsOnly && <small className="muted">Connect a wire to Output or export the fill values.</small>}
    </div>
    <section className="export-panel" key={output.id} aria-label="Export settings">
      <label className="field">File name
        <EditField className="mono" value={output.name} onCommit={(name) => patch(output.id, (node) => ({ ...node, name }))} />
      </label>
      <div className="field">
        <label htmlFor="save-dir">Save to</label>
        <div className="folder-field">
          <EditField id="save-dir" className="mono" value={settings.saveDir} onCommit={(saveDir) => set({ saveDir: saveDir.trim() })} />
          <button className="btn folder-btn" aria-label="Browse for folder" onClick={() => onFolder(output, false)}><Icon name="folder" /></button>
        </div>
        <div className="folder-default">
          <label className="check-field" title="Remember this folder for new projects and new Output nodes">
            <input type="checkbox" checked={isDefault} disabled={!isSaveFolder(settings.saveDir)}
              onChange={(event) => onDefault(event.currentTarget.checked ? settings.saveDir : '')} />
            Default for new outputs
          </label>
          {defaultDir && !isDefault && <button className="btn chip" title={defaultDir}
            onClick={() => set({ saveDir: defaultDir })}>Use default</button>}
        </div>
      </div>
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
    </section>
  </>;
}
