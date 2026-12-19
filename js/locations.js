import {
    collection, doc, getDocs, setDoc
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import { db } from "./firebase.js";

const initialLocations = ["Ashok Nagar", "Bhopal", "Gwalior", "Ramanujganj", "Khurai", "Online"];

export async function listLocations({ includeInactive = false, useRegistrationDefaults = false } = {}) {
    const snapshot = await getDocs(collection(db, "locations")).catch((error) => {
        if (useRegistrationDefaults && error.code === "permission-denied") return { docs: [] };
        throw error;
    });
    const locations = new Map(initialLocations.map((name, order) => [name, {
        id: name, name, active: true, order
    }]));
    for (const item of snapshot.docs) {
        const { name, active, order } = item.data();
        if (typeof name === "string" && typeof active === "boolean") {
            locations.set(item.id, {
                id: item.id,
                name,
                active,
                order: Number.isInteger(order) ? order : initialLocations.length + locations.size
            });
        }
    }
    return [...locations.values()]
        .filter((location) => location.active || includeInactive)
        .sort((first, second) => first.order - second.order || first.name.localeCompare(second.name));
}

function cleanLocationName(name) {
    const label = name.trim().replace(/\s+/g, " ");
    if (!label || label.length > 80 || label.includes("/")) {
        throw new Error("Use a location name between 1 and 80 characters with no slash.");
    }
    return label;
}

export async function setLocationActive(id, name, active, order) {
    const key = typeof id === "string" && id.trim() ? id.trim() : cleanLocationName(name);
    const label = cleanLocationName(name);
    await setDoc(doc(db, "locations", key), {
        name: label,
        active,
        ...(Number.isInteger(order) ? { order } : {})
    }, { merge: true });
}

export async function renameLocation(id, name) {
    const label = cleanLocationName(name);
    const locations = await listLocations({ includeInactive: true });
    const duplicate = locations.find((location) => location.id !== id
        && location.name.toLocaleLowerCase() === label.toLocaleLowerCase());
    if (duplicate) throw new Error("A location with that name already exists.");
    const current = locations.find((location) => location.id === id);
    if (!current) throw new Error("Could not find that location.");
    await setDoc(doc(db, "locations", id), {
        name: label,
        active: current.active,
        order: current.order
    }, { merge: true });
}

export async function getLocationName(id) {
    if (!id) return "";
    const locations = await listLocations({ includeInactive: true });
    return locations.find((location) => location.id === id)?.name || id;
}
