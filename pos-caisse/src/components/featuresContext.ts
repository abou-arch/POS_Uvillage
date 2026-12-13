// Fonctionnalités du magasin (0.36) pour les composants de l'écran de caisse : fournies par PosScreen.
import { createContext, useContext } from 'react';
import { cleanFeatures, type FeatureKey } from '../state/features';

export const FeaturesContext = createContext(cleanFeatures(null));
export const useFeature = (key: FeatureKey): boolean => useContext(FeaturesContext)[key];
