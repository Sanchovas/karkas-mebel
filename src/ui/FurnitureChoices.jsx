import { useId } from 'react';
import { facades, furnitureTypes, interiors } from '../domain/estimate';
import Icon from './Icon';

function ChoiceGroup({ legend, choices, value, onChange, className }) {
  const name = useId();
  return (
    <fieldset className="tool-fieldset">
      <legend>{legend}</legend>
      <div className={`tool-choices ${className ?? ''}`}>
        {choices.map(({ code, label, detail, sample, icon }) => (
          <label className="tool-choice" key={code}>
            <input type="radio" name={name} value={code} checked={value === code} onChange={() => onChange(code)} />
            {sample && <span className="facade-sample" data-facade={code} style={{ backgroundColor: sample }} aria-hidden="true" />}
            {icon && <Icon name={icon} />}
            <span><strong>{label}</strong>{detail && <small>{detail}</small>}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function FurnitureTypeChoices({ value, onChange, compact }) {
  if (compact) {
    return (
      <label className="tool-field">
        Тип мебели
        <select value={value} onChange={(event) => onChange(event.target.value)}>
          {Object.entries(furnitureTypes).map(([code, { name }]) => <option value={code} key={code}>{name}</option>)}
        </select>
      </label>
    );
  }
  const choices = Object.entries(furnitureTypes).map(([code, { name, detail }]) => ({
    code, label: name, detail, icon: code === 'cabinet' ? 'built' : code,
  }));
  return <ChoiceGroup legend="Тип мебели" choices={choices} value={value} onChange={onChange} />;
}

export function FacadeChoices({ value, onChange, open }) {
  const choices = Object.entries(facades).map(([code, { name, color }]) => ({ code, label: name, sample: color }));
  return <ChoiceGroup legend={open ? 'Материал отделки' : 'Материал фасада'} choices={choices} value={value} onChange={onChange} />;
}

export function InteriorChoices({ type, value, onChange }) {
  const choices = Object.entries(interiors).map(([code, { name, detail, media }]) => ({
    code, label: name, detail: type === 'media' ? media : detail,
  }));
  return <ChoiceGroup legend="Внутреннее наполнение" className="interior-choices" choices={choices} value={value} onChange={onChange} />;
}
