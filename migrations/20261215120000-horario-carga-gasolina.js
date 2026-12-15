'use strict';

const ID = 'horario_carga_gasolina';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('configuraciones', 'hora_inicio', {
      type: Sequelize.STRING(5),
      allowNull: true,
    });
    await queryInterface.addColumn('configuraciones', 'hora_fin', {
      type: Sequelize.STRING(5),
      allowNull: true,
    });
    await queryInterface.addColumn('configuraciones', 'zona_horaria', {
      type: Sequelize.STRING(64),
      allowNull: true,
    });
    await queryInterface.addColumn('configuraciones', 'actualizado_por', {
      type: Sequelize.INTEGER,
      allowNull: true,
    });

    await queryInterface.bulkInsert('configuraciones', [{
      identificador: ID,
      nombre: 'Horario de carga de gasolina',
      descripcion: 'Rango en el que el repartidor puede registrar una carga de gasolina.',
      activo: true,
      hora_inicio: '15:00',
      hora_fin: '20:00',
      zona_horaria: 'America/Mexico_City',
      actualizado_por: null,
      created_at: new Date(),
      updated_at: new Date(),
    }]);
  },

  async down(queryInterface) {
    await queryInterface.bulkDelete('configuraciones', { identificador: ID });
    await queryInterface.removeColumn('configuraciones', 'actualizado_por');
    await queryInterface.removeColumn('configuraciones', 'zona_horaria');
    await queryInterface.removeColumn('configuraciones', 'hora_fin');
    await queryInterface.removeColumn('configuraciones', 'hora_inicio');
  },
};
