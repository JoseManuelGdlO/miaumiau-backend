module.exports = (sequelize, DataTypes) => {
  const Configuracion = sequelize.define('Configuracion', {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    identificador: { type: DataTypes.STRING(80), allowNull: false, unique: true },
    nombre: { type: DataTypes.STRING(120), allowNull: false },
    descripcion: { type: DataTypes.TEXT, allowNull: true },
    activo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    hora_inicio: { type: DataTypes.STRING(5), allowNull: true },
    hora_fin: { type: DataTypes.STRING(5), allowNull: true },
    zona_horaria: { type: DataTypes.STRING(64), allowNull: true },
    actualizado_por: { type: DataTypes.INTEGER, allowNull: true },
  }, {
    tableName: 'configuraciones',
    underscored: true,
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  });

  return Configuracion;
};
