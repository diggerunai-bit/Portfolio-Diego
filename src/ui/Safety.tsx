import { DEVICE } from '../lib/device';
import { Component, type ReactNode } from 'react';

/** Si una pantalla falla, se dice y se puede salir de ella. Los datos siguen en el móvil: nunca una página en blanco. */
export class Safety extends Component<{ children: ReactNode; /** Al cambiar, se vuelve a intentar. */ place: string }, { bad?: boolean; place: string }> {
  override state: { bad?: boolean; place: string } = { place: this.props.place };
  static getDerivedStateFromError = () => ({ bad: true });
  static getDerivedStateFromProps = (p: { place: string }, s: { place: string }) => (p.place === s.place ? null : { bad: false, place: p.place });
  override render() {
    if (!this.state.bad) return this.props.children;
    return (
      <main className="screen">
        <div className="empty" role="alert">
          <span aria-hidden>🧯</span>
          <h3>Algo ha fallado en esta pantalla</h3>
          <p>Tus viajes siguen guardados en el {DEVICE}. Vuelve a abrirla y, si se repite, entra por otra pestaña.</p>
          <div className="row-btns">
            <button type="button" className="btn primary" onClick={() => location.reload()}>
              Volver a abrir
            </button>
          </div>
        </div>
      </main>
    );
  }
}
