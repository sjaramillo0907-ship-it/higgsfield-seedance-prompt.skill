// Almacenamiento simple en un archivo JSON (escritura atómica).
// Suficiente para cientos de galerías y decenas de miles de fotos.
const fs = require('fs');
const path = require('path');

class Store {
  constructor(file) {
    this.file = file;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.data = fs.existsSync(file)
      ? JSON.parse(fs.readFileSync(file, 'utf8'))
      : { galleries: [] };
  }

  save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }

  get galleries() {
    return this.data.galleries;
  }

  byId(id) {
    return this.data.galleries.find((g) => g.id === id);
  }

  bySlug(slug) {
    return this.data.galleries.find((g) => g.slug === slug);
  }
}

module.exports = Store;
