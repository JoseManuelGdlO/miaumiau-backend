const express = require('express');
const { configuraciones } = require('./cache');
const { leerHorarioCarga } = require('./horario-carga');

const router = express.Router();

router.get('/', (req, res) => {
  res.json({ success: true, data: configuraciones() });
});

router.get('/horario-carga', async (req, res) => {
  const horario = await leerHorarioCarga();
  res.json({
    success: true,
    data: {
      hora_inicio: horario.hora_inicio,
      hora_fin: horario.hora_fin,
      zona_horaria: horario.zona_horaria,
    },
  });
});

module.exports = router;
