import rawRgb from '../assets/alpha-guide/straight-rgb.png';
import multipliedRgb from '../assets/alpha-guide/premultiplied-rgb.png';
import alpha from '../assets/alpha-guide/alpha.png';
import straightView from '../assets/alpha-guide/straight-view.png';
import multipliedView from '../assets/alpha-guide/premultiplied-view.png';
import doubleAlpha from '../assets/alpha-guide/double-alpha.png';

export function AlphaGuide() {
  return <div className="alpha-guide">
    <table aria-label="The same texture stored with straight and premultiplied alpha">
      <thead><tr><td /><th scope="col">Stored RGB</th><th scope="col">Alpha (A)</th><th scope="col">On a background</th></tr></thead>
      <tbody>
        <tr><th scope="row">On<br /><span>Straight</span></th>
          <td><img src={rawRgb} alt="Color texture with full color in its transparent areas" /></td>
          <td><img src={alpha} alt="White center fading to black at the edge" /></td>
          <td><img src={straightView} alt="Straight texture blended onto a checkerboard" /></td>
        </tr>
        <tr><th scope="row">Off<br /><span>Premultiplied</span></th>
          <td><img src={multipliedRgb} alt="The same texture with RGB darkened in proportion to transparency" /></td>
          <td><img src={alpha} alt="The same unchanged alpha mask" /></td>
          <td><img src={multipliedView} alt="Premultiplied texture blended correctly onto the same background" /></td>
        </tr>
      </tbody>
    </table>
    <div className="alpha-example">
      <img src={doubleAlpha} alt="Dark edge from applying alpha twice" />
      <span>Both rows look the same when blended correctly. A premultiplied texture read as straight gets a dark edge.</span>
    </div>
  </div>;
}
