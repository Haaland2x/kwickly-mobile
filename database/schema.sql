CREATE DATABASE IF NOT EXISTS kwickly_mobile_db;
USE kwickly_mobile_db;
CREATE TABLE IF NOT EXISTS users (
 user_id INT AUTO_INCREMENT PRIMARY KEY,
 name VARCHAR(100) NOT NULL,
 email VARCHAR(255) NOT NULL UNIQUE,
 password_hash VARCHAR(255) NOT NULL,
 role ENUM('customer','provider','admin') NOT NULL,
 status ENUM('pending','active','disabled') NOT NULL DEFAULT 'pending',
 location VARCHAR(100)
);
CREATE TABLE IF NOT EXISTS services (
 service_id INT AUTO_INCREMENT PRIMARY KEY,
 provider_id INT NOT NULL,
 title VARCHAR(100) NOT NULL,
 description TEXT NOT NULL,
 category VARCHAR(50) NOT NULL,
 price DECIMAL(10,2) NOT NULL CHECK (price >= 0),
 location VARCHAR(100) NOT NULL,
 active BOOLEAN NOT NULL DEFAULT TRUE,
 FOREIGN KEY (provider_id) REFERENCES users(user_id)
);
CREATE TABLE IF NOT EXISTS bookings (
 booking_id INT AUTO_INCREMENT PRIMARY KEY,
 customer_id INT NOT NULL,
 service_id INT NOT NULL,
 booking_date DATE NOT NULL,
 status ENUM('pending','accepted','rejected','completed') NOT NULL DEFAULT 'pending',
 price DECIMAL(10,2) NOT NULL CHECK (price >= 0),
 FOREIGN KEY (customer_id) REFERENCES users(user_id),
 FOREIGN KEY (service_id) REFERENCES services(service_id)
);
-- Simulated payments: one per booking (UNIQUE), amount is the booking's price snapshot.
CREATE TABLE IF NOT EXISTS payments (
 payment_id INT AUTO_INCREMENT PRIMARY KEY,
 booking_id INT NOT NULL UNIQUE,
 customer_id INT NOT NULL,
 amount DECIMAL(10,2) NOT NULL CHECK (amount >= 0),
 status ENUM('succeeded') NOT NULL DEFAULT 'succeeded',
 created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY (booking_id) REFERENCES bookings(booking_id),
 FOREIGN KEY (customer_id) REFERENCES users(user_id)
);
