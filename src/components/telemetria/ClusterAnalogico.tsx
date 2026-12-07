import React from 'react';

export interface ClusterAnalogicoProps {
  rpm: number;
  velocidade?: number;
  temperatura?: number | null;
  nivelCombustivel?: number | null;
  ignicaoLigada?: boolean;
  tamanho?: 'sm' | 'md' | 'lg';
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180.0;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number) {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArcFlag = endAngle - startAngle <= 180 ? '0' : '1';
  return ['M', start.x, start.y, 'A', r, r, 0, largeArcFlag, 0, end.x, end.y].join(' ');
}

export const ClusterAnalogico: React.FC<ClusterAnalogicoProps> = ({
  rpm,
  velocidade = 0,
  temperatura = null,
  nivelCombustivel = null,
  ignicaoLigada = true,
  tamanho = 'md',
}) => {
  const velAtual = Number(velocidade) || 0;
  const emDeslocamento = velAtual >= 1.5;
  const rpmEntrada = Number(rpm) || 0;
  // Funciona 100% local/offline: se houver deslocamento GPS (vel >= 1.5) com ignição ativa, mantém ponteiros vivos
  const motorDesligado = !ignicaoLigada || (rpmEntrada <= 0 && !emDeslocamento);
  const ativo = !motorDesligado;

  // RPM normalizado (0 a 8000 RPM => escala 0 a 80 x100)
  // Se ECU não responder RPM durante deslocamento real, usa estimativa proporcional suave pela velocidade GPS
  const rpmEfetivo = rpmEntrada > 0
    ? rpmEntrada
    : (emDeslocamento ? Math.min(4500, Math.round(900 + velAtual * 38)) : 0);
  const rpmSeguro = ativo ? Math.max(0, Math.min(8000, rpmEfetivo)) : 0;
  // Ângulo do ponteiro central: -120° (0 RPM) a +120° (8000 RPM)
  const rpmAngulo = -120 + (rpmSeguro / 8000) * 240;

  // Temperatura do motor (faixa padrão 40°C a 120°C)
  // Quando desligado, ponteiro repousa estritamente no batente inferior ('C' / Frio = 40°C / tempPct = 0)
  const temTempValida = ativo && temperatura !== null && temperatura !== undefined && Number(temperatura) > 0;
  const tempValor = temTempValida ? Number(temperatura) : 40;
  const tempClamped = Math.max(40, Math.min(120, tempValor));
  const tempPct = temTempValida ? (tempClamped - 40) / 80 : 0;
  // Mostrador esquerdo: C (embaixo, -145°) até H (em cima, -35°) -> 110° de curso
  // Usamos pivô (64, 96): C em 215° (-145°) e H em 325° (-35°)
  const tempAngulo = -145 + tempPct * 110;

  // Nível de combustível (0% a 100%)
  // Mantém indicação se houver dado persistido válido; caso contrário, repousa no batente base 'E'
  const temCombValido = ativo && nivelCombustivel !== null && nivelCombustivel !== undefined && Number(nivelCombustivel) >= 0;
  const combValor = temCombValido ? Number(nivelCombustivel) : 0;
  const combClamped = Math.max(0, Math.min(100, combValor));
  const combPct = temCombValido ? combClamped / 100 : 0;
  // Mostrador direito: E (embaixo, +145°) até F (em cima, +35°) -> 110° de curso
  // Quando offline ou desligado, o ponteiro de combustível repousa estritamente no batente E (145°)
  const combAngulo = temCombValido ? (145 - combPct * 110) : 145;

  // Escala de marcas do tacômetro (0 a 80, de 10 em 10 => 0, 10, 20, 30, 40, 50, 60, 70, 80)
  const marcasRpm = [0, 10, 20, 30, 40, 50, 60, 70, 80];

  const maxWidthClass =
    tamanho === 'sm'
      ? 'max-w-[270px]'
      : tamanho === 'lg'
      ? 'max-w-[400px]'
      : 'max-w-[325px]';

  return (
    <div className={`w-full ${maxWidthClass} mx-auto select-none`}>
      <svg
        viewBox="0 0 320 166"
        className="w-full h-auto overflow-visible drop-shadow-[0_4px_14px_rgba(0,0,0,0.7)]"
      >
        <defs>
          {/* Gradiente metálico escuro do fundo dos mostradores */}
          <radialGradient id="dialBgCluster" cx="50%" cy="50%" r="55%">
            <stop offset="0%" stopColor="#0f172a" />
            <stop offset="72%" stopColor="#090d16" />
            <stop offset="100%" stopColor="#020617" />
          </radialGradient>

          {/* Brilho sutil de cúpula de vidro */}
          <linearGradient id="glassReflection" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="rgba(255,255,255,0.07)" />
            <stop offset="45%" stopColor="rgba(255,255,255,0.01)" />
            <stop offset="100%" stopColor="rgba(0,0,0,0.25)" />
          </linearGradient>

          {/* Sombra do ponteiro */}
          <filter id="needleGlow" x="-30%" y="-30%" width="160%" height="160%">
            <feDropShadow dx="0" dy="1" stdDeviation="2" floodColor="#ef4444" floodOpacity="0.75" />
          </filter>
        </defs>

        {/* ============================================================ */}
        {/* MOSTRADOR ESQUERDO: TEMPERATURA DO MOTOR (C -> H)            */}
        {/* ============================================================ */}
        <g>
          {/* Moldura circular lateral esquerda */}
          <circle
            cx={64}
            cy={96}
            r={50}
            fill="url(#dialBgCluster)"
            stroke="#1e293b"
            strokeWidth="2.5"
          />

          {/* Trilho base do arco de temperatura (-145° a -35°) */}
          <path
            d={describeArc(64, 96, 41, -145, -35)}
            fill="none"
            stroke="#1e293b"
            strokeWidth="5"
            strokeLinecap="round"
          />

          {/* Faixa Normal (Azul/Verde: -145° a -62°) */}
          <path
            d={describeArc(64, 96, 41, -145, -62)}
            fill="none"
            stroke="#10b981"
            strokeWidth="3.5"
            strokeOpacity={ativo ? 0.8 : 0.3}
          />

          {/* Faixa Alerta/Crítica Vermelha próxima ao H (-60° a -35°) */}
          <path
            d={describeArc(64, 96, 41, -60, -35)}
            fill="none"
            stroke="#ef4444"
            strokeWidth="4.5"
            strokeLinecap="round"
          />

          {/* Ticks de escala C - Meio - H */}
          {[-145, -117.5, -90, -62.5, -35].map((ang, idx) => {
            const p1 = polarToCartesian(64, 96, 35, ang);
            const p2 = polarToCartesian(64, 96, 44, ang);
            return (
              <line
                key={idx}
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke={idx === 4 ? '#ef4444' : '#94a3b8'}
                strokeWidth={idx % 2 === 0 ? '1.8' : '1.2'}
              />
            );
          })}

          {/* Letras H (Quente) e C (Frio) */}
          <text
            x={42}
            y={58}
            fill="#f87171"
            fontSize="9"
            fontWeight="900"
            fontFamily="monospace"
            textAnchor="middle"
          >
            H
          </text>
          <text
            x={42}
            y={139}
            fill="#38bdf8"
            fontSize="9"
            fontWeight="900"
            fontFamily="monospace"
            textAnchor="middle"
          >
            C
          </text>

          {/* Ícone Termômetro minimalista e leitura digital */}
          <text
            x={50}
            y={94}
            fill="#94a3b8"
            fontSize="7.5"
            fontWeight="700"
            fontFamily="sans-serif"
            textAnchor="middle"
          >
            TEMP
          </text>
          <text
            x={50}
            y={106}
            fill={temTempValida && tempValor >= 100 ? '#f87171' : '#e2e8f0'}
            fontSize="9.5"
            fontWeight="800"
            fontFamily="monospace"
            textAnchor="middle"
          >
            {temTempValida ? `${Math.round(tempValor)}°C` : '--°C'}
          </text>

          {/* Ponteiro da Temperatura */}
          <g
            style={{
              transform: `rotate(${tempAngulo}deg)`,
              transformOrigin: '64px 96px',
              transition: 'transform 0.4s ease-out',
            }}
          >
            <polygon
              points="62.2,96 65.8,96 64,56"
              fill="#ef4444"
              filter="url(#needleGlow)"
            />
          </g>
          <circle cx={64} cy={96} r={5} fill="#1e293b" stroke="#475569" strokeWidth="1.5" />
          <circle cx={64} cy={96} r={2} fill="#ef4444" />
        </g>

        {/* ============================================================ */}
        {/* MOSTRADOR DIREITO: NÍVEL DE COMBUSTÍVEL (E -> F)             */}
        {/* ============================================================ */}
        <g>
          {/* Moldura circular lateral direita */}
          <circle
            cx={256}
            cy={96}
            r={50}
            fill="url(#dialBgCluster)"
            stroke="#1e293b"
            strokeWidth="2.5"
          />

          {/* Trilho base do arco de combustível (+35° a +145°) */}
          <path
            d={describeArc(256, 96, 41, 35, 145)}
            fill="none"
            stroke="#1e293b"
            strokeWidth="5"
            strokeLinecap="round"
          />

          {/* Faixa Normal (Verde/Ciano: +35° a +118°) */}
          <path
            d={describeArc(256, 96, 41, 35, 118)}
            fill="none"
            stroke="#10b981"
            strokeWidth="3.5"
            strokeOpacity={ativo ? 0.8 : 0.3}
          />

          {/* Faixa de Reserva Vermelha próxima ao E (+120° a +145°) */}
          <path
            d={describeArc(256, 96, 41, 120, 145)}
            fill="none"
            stroke="#ef4444"
            strokeWidth="4.5"
            strokeLinecap="round"
          />

          {/* Ticks de escala F - Meio - E */}
          {[35, 62.5, 90, 117.5, 145].map((ang, idx) => {
            const p1 = polarToCartesian(256, 96, 35, ang);
            const p2 = polarToCartesian(256, 96, 44, ang);
            return (
              <line
                key={idx}
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke={idx === 4 ? '#ef4444' : '#94a3b8'}
                strokeWidth={idx % 2 === 0 ? '1.8' : '1.2'}
              />
            );
          })}

          {/* Letras F (Cheio) e E (Vazio) */}
          <text
            x={278}
            y={58}
            fill="#34d399"
            fontSize="9"
            fontWeight="900"
            fontFamily="monospace"
            textAnchor="middle"
          >
            F
          </text>
          <text
            x={278}
            y={139}
            fill="#f87171"
            fontSize="9"
            fontWeight="900"
            fontFamily="monospace"
            textAnchor="middle"
          >
            E
          </text>

          {/* Ícone Bomba de Combustível e leitura percentual */}
          <text
            x={270}
            y={94}
            fill="#fbbf24"
            fontSize="7.5"
            fontWeight="700"
            fontFamily="sans-serif"
            textAnchor="middle"
          >
            ⛽ TANQUE
          </text>
          <text
            x={270}
            y={106}
            fill={temCombValido && combValor <= 15 ? '#f87171' : '#e2e8f0'}
            fontSize="9.5"
            fontWeight="800"
            fontFamily="monospace"
            textAnchor="middle"
          >
            {temCombValido ? `${Math.round(combClamped)}%` : '--%'}
          </text>

          {/* Ponteiro do Combustível */}
          <g
            style={{
              transform: `rotate(${combAngulo}deg)`,
              transformOrigin: '256px 96px',
              transition: 'transform 0.4s ease-out',
            }}
          >
            <polygon
              points="254.2,96 257.8,96 256,56"
              fill="#ef4444"
              filter="url(#needleGlow)"
            />
          </g>
          <circle cx={256} cy={96} r={5} fill="#1e293b" stroke="#475569" strokeWidth="1.5" />
          <circle cx={256} cy={96} r={2} fill="#ef4444" />
        </g>

        {/* ============================================================ */}
        {/* MOSTRADOR CENTRAL PRINCIPAL: TACÔMETRO / RPM (0 a 80 x100)   */}
        {/* ============================================================ */}
        <g>
          {/* Aro externo metálico escuro */}
          <circle
            cx={160}
            cy={94}
            r={74}
            fill="url(#dialBgCluster)"
            stroke="#334155"
            strokeWidth="3"
          />
          <circle
            cx={160}
            cy={94}
            r={70}
            fill="none"
            stroke="#0f172a"
            strokeWidth="1.5"
          />

          {/* Trilho de fundo do arco de RPM (-120° a +120°) */}
          <path
            d={describeArc(160, 94, 62, -120, 120)}
            fill="none"
            stroke="#1e293b"
            strokeWidth="6"
            strokeLinecap="round"
          />

          {/* Faixa Verde Econômica: 0 a 30 (-120° a -30°) */}
          <path
            d={describeArc(160, 94, 62, -120, -30)}
            fill="none"
            stroke="#10b981"
            strokeWidth="4.5"
            strokeOpacity={ativo ? 0.9 : 0.35}
          />

          {/* Faixa Amarela/Laranja: 30 a 60 (-30° a +60°) */}
          <path
            d={describeArc(160, 94, 62, -30, 60)}
            fill="none"
            stroke="#f59e0b"
            strokeWidth="4.5"
            strokeOpacity={ativo ? 0.9 : 0.35}
          />

          {/* Faixa Vermelha Redline: 60 a 80 (+60° a +120°) */}
          <path
            d={describeArc(160, 94, 62, 60, 120)}
            fill="none"
            stroke="#ef4444"
            strokeWidth="5.5"
            strokeLinecap="round"
          />

          {/* Ticks secundários intermediários (a cada 5 x100 RPM) */}
          {Array.from({ length: 17 }).map((_, i) => {
            const valorEscala = i * 5; // 0, 5, 10, ..., 80
            const ang = -120 + (valorEscala / 80) * 240;
            const isPrincipal = valorEscala % 10 === 0;
            const rInterno = isPrincipal ? 52 : 56;
            const rExterno = 64;
            const p1 = polarToCartesian(160, 94, rInterno, ang);
            const p2 = polarToCartesian(160, 94, rExterno, ang);
            const corTick =
              valorEscala >= 60 ? '#ef4444' : valorEscala >= 30 ? '#fbbf24' : '#e2e8f0';

            return (
              <line
                key={i}
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke={corTick}
                strokeWidth={isPrincipal ? '2' : '1'}
                strokeOpacity={isPrincipal ? 1 : 0.65}
              />
            );
          })}

          {/* Números da escala (0, 10, 20, 30, 40, 50, 60, 70, 80) */}
          {marcasRpm.map((marca) => {
            const ang = -120 + (marca / 80) * 240;
            const pos = polarToCartesian(160, 94, 42, ang);
            const isRedline = marca >= 60;
            return (
              <text
                key={marca}
                x={pos.x}
                y={pos.y + 3}
                fill={isRedline ? '#f87171' : '#f8fafc'}
                fontSize="8.5"
                fontWeight="800"
                fontFamily="monospace"
                textAnchor="middle"
              >
                {marca}
              </text>
            );
          })}

          {/* Legenda Superior "RPM x100" */}
          <text
            x={160}
            y={70}
            fill="#64748b"
            fontSize="7"
            fontWeight="800"
            fontFamily="monospace"
            letterSpacing="0.8"
            textAnchor="middle"
          >
            RPM x100
          </text>

          {/* Display Digital Compacto no Centro Inferior */}
          <rect
            x={122}
            y={118}
            width={76}
            height={22}
            rx={6}
            fill="#020617"
            stroke={ativo && rpmSeguro > 0 ? '#10b981' : '#1e293b'}
            strokeWidth="1"
            strokeOpacity="0.6"
          />
          <text
            x={160}
            y={132.5}
            fill={ativo && rpmSeguro >= 6000 ? '#f87171' : ativo && rpmSeguro > 0 ? '#34d399' : '#94a3b8'}
            fontSize="10"
            fontWeight="900"
            fontFamily="monospace"
            textAnchor="middle"
          >
            {ativo ? `${Math.round(rpmSeguro)} RPM` : '0 RPM'}
          </text>

          {/* Reflexo sutil no mostrador central */}
          <circle cx={160} cy={94} r={68} fill="url(#glassReflection)" pointerEvents="none" />

          {/* Ponteiro Principal do Tacômetro */}
          <g
            style={{
              transform: `rotate(${rpmAngulo}deg)`,
              transformOrigin: '160px 94px',
              transition: 'transform 0.4s ease-out',
            }}
          >
            {/* Cauda e haste afilada do ponteiro */}
            <polygon
              points="157.8,104 162.2,104 160.8,36 159.2,36"
              fill="#ef4444"
              filter="url(#needleGlow)"
            />
          </g>

          {/* Calota central do ponteiro */}
          <circle cx={160} cy={94} r={8} fill="#1e293b" stroke="#475569" strokeWidth="2" />
          <circle cx={160} cy={94} r={3.2} fill="#ef4444" />
        </g>
      </svg>
    </div>
  );
};

export default ClusterAnalogico;

