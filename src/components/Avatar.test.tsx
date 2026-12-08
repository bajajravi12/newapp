import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Avatar } from './Avatar';

describe('Avatar component', () => {
  it('renders initials when no image source is provided', () => {
    render(<Avatar name="Priya Sharma" />);
    expect(screen.getByText('PS')).toBeTruthy();
  });

  it('renders online indicator when isOnline is true', () => {
    render(<Avatar name="Arjun Mehta" isOnline />);
    expect(screen.getByLabelText('Online')).toBeTruthy();
  });
});
